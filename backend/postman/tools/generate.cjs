// Sinh Collection + 2 Environment Postman cho Recipe App.
//
// Chạy từ thư mục backend:
//   node postman/tools/generate.cjs              ghi đè các file JSON trong backend/postman
//   node postman/tools/generate.cjs --check      chỉ so sánh với file hiện có, khác thì exit 1
//   node postman/tools/generate.cjs --out <dir>  ghi ra thư mục khác (để thử)
//
// Script chỉ dùng fs/path của Node: không đọc .env, không gửi HTTP request,
// không kết nối database, không chứa secret hay tài khoản thật. Kết quả chỉ
// phụ thuộc vào nội dung file này nên chạy lại bao nhiêu lần cũng ra cùng kết quả.
'use strict';
const fs = require('fs');
const path = require('path');

const ARGS = process.argv.slice(2);
const CHECK = ARGS.includes('--check');
const OUT_AT = ARGS.indexOf('--out');
if (OUT_AT !== -1 && !ARGS[OUT_AT + 1]) throw new Error('Thiếu thư mục sau --out');
const OUT = OUT_AT !== -1 ? path.resolve(ARGS[OUT_AT + 1]) : path.resolve(__dirname, '..');

// Canary chỉ có hiệu lực tối đa 60 phút kể từ lần xác minh thành công gần nhất.
const CANARY_TTL_MS = 60 * 60 * 1000;
// Giới hạn cứng số vòng lặp của C03 (phòng vòng lặp vô hạn).
const CLEANUP_LOOP_CAP = 300;
// Số trang tối đa mỗi danh sách khi liệt kê dữ liệu (50 mục/trang).
const SCAN_PAGE_CAP = 40;
// Loại dữ liệu xoá được qua API, theo thứ tự xoá: con trước, công thức sau cùng.
const CLEAN_ORDER = { shoppingItem: 1, mealPlan: 2, review: 3, favorite: 4, recipe: 5 };

// ---------------------------------------------------------------- helpers --
const lines = (s) => s.replace(/^\n/, '').replace(/\s+$/, '').split('\n');
const ev = (listen, code) => ({ listen, script: { type: 'text/javascript', exec: lines(code) } });

// Đoạn đầu của mọi Test Script request: body JSON, hàm kiểm tra status/thông báo.
const PRELUDE = `
var E = pm.environment;
var b; try { b = pm.response.json(); } catch (e) { b = undefined; }
function st(code) { pm.test('Status ' + code, function () { pm.response.to.have.status(code); }); }
function msgHas(t) { pm.test('Thông báo lỗi có "' + t + '"', function () { pm.expect([].concat(b && b.message)).to.include(t); }); }
function ids(list) { return (list || []).map(function (x) { return String(x.id); }); }`;

// Khoá định danh một mục trong created. Review không có id riêng trong API xoá:
// nó được xác định bởi (chủ sở hữu, nguồn, recipeId), nên khoá phải chứa cả owner.
const KEY_FN = `
function keyOf(x) {
  if (x.unknown) return x.type + ':?:' + x.owner + ':' + x.request + ':' + x.at;
  return x.type === 'review' ? ['review', x.owner, x.source || 'LOCAL', x.id].join(':') : x.type + ':' + x.id;
}
// Đọc created. Hỏng (không phải mảng JSON) thì trả null để KHÔNG ghi đè dấu vết cũ.
function loadCreated() {
  var v = E.get('created');
  if (v === undefined || v === null || v === '') return [];
  try { var a = JSON.parse(v); return Array.isArray(a) ? a : null; } catch (e) { return null; }
}`;

// Theo dõi dữ liệu do lần chạy tạo ra: created = [{type,id,owner,runId,done,...}].
// user và media không xoá được qua API: chỉ ghi lại để báo cáo.
const TRACK = `${KEY_FN}
function track(type, id, owner, extra) {
  var list = loadCreated();
  if (!list) {
    pm.test('[track] Biến created hỏng: không ghi đè, cần kiểm tra tay', function () { pm.expect.fail('created không phải mảng JSON'); });
    return;
  }
  var item = { type: type, id: String(id), owner: owner, runId: E.get('runId'), done: false };
  Object.keys(extra || {}).forEach(function (k) { item[k] = extra[k]; });
  var k = keyOf(item), old = null;
  list.forEach(function (x) { if (x.runId === item.runId && keyOf(x) === k) old = x; });
  if (old) { old.done = false; delete old.failed; old.attempts = 0; }   // tạo lại sau khi đã xoá
  else list.push(item);
  E.set('created', JSON.stringify(list));
}
// Response 2xx nhưng không đọc được id: ghi một mục "unknown" để Cleanup và Setup
// biết còn dữ liệu chưa xác định, thay vì để script dừng giữa chừng.
function trackUnknown(type, owner, why) {
  var list = loadCreated();
  if (!list) return;
  list.push({ type: type, id: null, owner: owner, runId: E.get('runId'), done: false, unknown: true,
    request: pm.info.requestName, status: pm.response.code, at: Date.now(), note: why });
  E.set('created', JSON.stringify(list));
  pm.test('[track] Đọc được id của ' + type + ' vừa tạo', function () { pm.expect.fail(why); });
}
// Gọi ở ĐẦU test script của mọi request có thể tạo dữ liệu, kể cả case lỗi:
// response 2xx nghĩa là đã tạo (hoặc có thể đã tạo) nên phải theo dõi ngay.
function trackCreated(type, owner, expected, pick, extraOf) {
  var code = pm.response.code;
  if (code < 200 || code >= 300) return [];
  var got;
  try { got = pick(b); } catch (e) { got = undefined; }
  var idList = [].concat(got === undefined || got === null ? [] : got)
    .filter(function (x) { return x !== undefined && x !== null && String(x) !== ''; });
  if (!idList.length) {
    trackUnknown(type, owner, 'HTTP ' + code + ' nhưng không đọc được id từ response');
    return [];
  }
  var extra = {};
  try { extra = extraOf ? extraOf(b) || {} : {}; } catch (e) { extra = {}; }
  if (code !== expected) console.warn('[track] "' + pm.info.requestName + '" trả ' + code + ' ngoài dự kiến, đã ghi ' + type + ' vào created để Cleanup xử lý.');
  idList.forEach(function (id) { track(type, id, owner, extra); });
  return idList;
}
function markDone(type, id, owner, source) {
  var list = loadCreated();
  if (!list) return;
  var k = keyOf({ type: type, id: String(id), owner: owner, source: source });
  list.forEach(function (x) { if (x.runId === E.get('runId') && keyOf(x) === k) { x.done = true; x.doneBy = pm.info.requestName; } });
  E.set('created', JSON.stringify(list));
}`;

// Đoạn kiểm tra "còn dữ liệu tồn đọng" dùng chung cho S00, S01, S02, S03b, S04, S05.
const PENDING_FN = `
function setupPending(E) {
  var reasons = [];
  function arr(k) {
    var v = E.get(k);
    if (v === undefined || v === null || v === '') return [];
    try { var a = JSON.parse(v); return Array.isArray(a) ? a : null; } catch (e) { return null; }
  }
  var created = arr('created');
  if (created === null) reasons.push('biến created không đọc được (không phải mảng JSON)');
  else {
    var left = created.filter(function (x) { return x && !x.done && x.type !== 'user' && x.type !== 'media'; });
    if (left.length) reasons.push(left.length + ' mục trong created chưa được dọn (runId ' + E.get('runId') + ')');
  }
  ['createdOrphans', 'cleanupManual'].forEach(function (k) {
    var a = arr(k);
    if (a === null) reasons.push('biến ' + k + ' không đọc được');
    else if (a.length) reasons.push(a.length + ' mục trong ' + k + ' cần xử lý tay');
  });
  if (E.get('promotedUserId')) reasons.push('user id ' + E.get('promotedUserId') + ' vẫn đang được nâng lên ADMIN');
  return reasons;
}`;

// Canary hợp lệ khi: được xác minh cho đúng runId, đúng baseUrl, đúng environment, trong 60 phút.
const CANARY_FN = `
function canaryProblem(E) {
  var runId = E.get('runId');
  if (!runId) return 'chưa có runId, hãy chạy 00 Setup';
  if (E.get('canaryRunId') !== runId) return 'canary chưa được xác minh cho runId hiện tại';
  if (E.get('canaryBaseUrl') !== E.get('baseUrl')) return 'baseUrl đã đổi sau khi xác minh canary';
  if (E.get('canaryEnvName') !== String(pm.environment.name || '')) return 'environment đã đổi sau khi xác minh canary';
  var at = Number(E.get('canaryVerifiedAt'));
  var age = Date.now() - at;
  if (!at || !(age >= 0) || age > ${CANARY_TTL_MS}) return 'canary đã hết hạn (quá 60 phút) hoặc thời điểm xác minh không hợp lệ';
  return '';
}`;

// baseUrl phải đúng dạng http(s)://host[:port] (không đường dẫn, không user:pass@)
// và host phải nằm trong canaryAllowedHosts thì mới được gửi thông tin canary.
const HOST_FN = `
function baseUrlHost(u) {
  var m = /^https?:\\/\\/([A-Za-z0-9.-]+|\\[[0-9A-Fa-f:.]+\\])(?::\\d{1,5})?$/.exec(String(u || ''));
  return m ? m[1].toLowerCase().replace(/^\\[|\\]$/g, '') : '';
}
function hostAllowed(E) {
  var host = baseUrlHost(E.get('baseUrl'));
  if (!host) return false;
  var allowed = String(E.get('canaryAllowedHosts') || '').split(',')
    .map(function (s) { return s.trim().toLowerCase(); }).filter(Boolean);
  return allowed.indexOf(host) !== -1;
}`;

// Xác minh canary từ response login (S03 và C00b). Chỉ đặt các biến canary khi khớp.
const CANARY_VERIFY = `
['canaryRunId', 'canaryBaseUrl', 'canaryEnvName', 'canaryVerifiedAt'].forEach(function (k) { E.set(k, ''); });
st(200);
var marker = String(E.get('expectedDbMarker') || '');
var canaryOk = pm.response.code === 200 && !!b && !!b.user &&
  marker.length >= 12 && b.user.name === marker &&
  String(b.user.email).toLowerCase() === String(E.get('canaryEmail')).trim().toLowerCase();
pm.test('Canary khớp expectedDbMarker (>= 12 ký tự)', function () { pm.expect(canaryOk).to.eql(true); });
if (canaryOk) {
  E.set('canaryRunId', E.get('runId'));
  E.set('canaryBaseUrl', E.get('baseUrl'));
  E.set('canaryEnvName', String(pm.environment.name || ''));
  E.set('canaryVerifiedAt', String(Date.now()));
  console.log('Canary OK cho runId ' + E.get('runId') + ', hiệu lực 60 phút.');
} else {
  console.warn('Canary KHÔNG khớp: mọi request ghi sẽ bị chặn.');
}`;

const AUTH = {
  u1: { var: 'accessToken' },
  u2: { var: 'user2Token' },
  admin: { var: 'adminToken' },
  invalid: { var: 'invalidToken' },
  tampered: { var: 'tamperedToken' },
  forged: { var: 'forgedPayloadToken' },
};

function url(p, query) {
  const [pathPart] = p.split('?');
  const q = query || [];
  const raw = '{{baseUrl}}/' + pathPart.replace(/^\//, '') + (q.length ? '?' + q.map(([k, v]) => k + '=' + v).join('&') : '');
  return {
    raw,
    host: ['{{baseUrl}}'],
    path: pathPart.replace(/^\//, '').split('/').filter(Boolean),
    ...(q.length ? { query: q.map(([key, value]) => ({ key, value })) } : {}),
  };
}

/**
 * o.auth: u1 (mặc định, kế thừa collection) | u2 | admin | none | invalid | tampered | forged | scheme
 * o.needs: biến phải có giá trị; thiếu thì request tự bỏ qua.
 * o.slow / o.ext: ngưỡng thời gian phản hồi riêng.
 */
function req(name, method, p, o = {}) {
  const auth = o.auth || 'u1';
  const needs = [...(o.needs || [])];
  if (AUTH[auth] && !needs.includes(AUTH[auth].var)) needs.unshift(AUTH[auth].var);
  if (auth === 'scheme') needs.unshift('accessToken');

  // Một script duy nhất: thiếu biến thì bỏ qua và KHÔNG chạy phần còn lại.
  const pre = [];
  if (o.slow) pre.push(`pm.variables.set('__timeLimit', pm.environment.get('maxResponseTimeSlow'));`);
  if (o.ext) pre.push(`pm.variables.set('__timeLimit', pm.environment.get('maxResponseTimeExternal'));`);
  if (needs.length) {
    pre.push(`var __miss = ${JSON.stringify(needs)}.filter(function (k) { return !pm.environment.get(k); });
if (__miss.length) {
  console.warn('[SKIP] "' + pm.info.requestName + '": thiếu biến ' + __miss.join(', '));
  pm.execution.skipRequest();
}`);
    if (o.pre) pre.push(`if (!__miss.length) {\n${o.pre.trim()}\n}`);
  } else if (o.pre) pre.push(o.pre.trim());

  const events = [];
  if (pre.length) events.push(ev('prerequest', pre.join('\n')));
  // o.creates: request có thể tạo dữ liệu. Việc theo dõi được chèn ở ĐẦU test
  // script, trước mọi kiểm tra khác, để lỗi ở phần sau không làm mất dấu vết.
  let testCode = o.test ? o.test.replace(/^\n/, '').replace(/\s+$/, '') : '';
  if (o.creates) {
    const c = o.creates;
    const extra = c.extra ? `, function (b) { return ${c.extra}; }` : '';
    testCode = `trackCreated(${JSON.stringify(c.type)}, ${JSON.stringify(c.owner)}, ${c.expected}, function (b) { return ${c.pick || 'b.id'}; }${extra});\n` + testCode;
  }
  if (testCode) {
    events.push(ev('test', `(function () {${PRELUDE}${o.track || o.creates ? TRACK : ''}\n${testCode}\n})();`));
  }

  const request = { method, header: [], url: url(p, o.query) };
  if (o.body !== undefined) {
    request.header.push({ key: 'Content-Type', value: 'application/json' });
    request.body = { mode: 'raw', raw: JSON.stringify(o.body, null, 2), options: { raw: { language: 'json' } } };
  }
  if (o.formdata) request.body = { mode: 'formdata', formdata: o.formdata };
  if (o.bearer) request.auth = { type: 'bearer', bearer: [{ key: 'token', value: `{{${o.bearer}}}`, type: 'string' }] };
  else if (auth === 'none') request.auth = { type: 'noauth' };
  else if (auth === 'scheme') {
    request.auth = { type: 'noauth' };
    request.header.push({ key: 'Authorization', value: 'Token {{accessToken}}' });
  } else if (auth !== 'u1') {
    request.auth = { type: 'bearer', bearer: [{ key: 'token', value: `{{${AUTH[auth].var}}}`, type: 'string' }] };
  }
  if (o.desc) request.description = o.desc;
  return { name, event: events, request };
}

const folder = (name, description, item) => ({ name, description, item });

// ------------------------------------------------------------ collection --
const GUARD = `
// LỚP CHẶN DÙNG CHUNG (chạy trước mọi request). Bị chặn thì gọi
// pm.execution.skipRequest(): request không được gửi, các pre-request còn lại
// và Test Script của request đó không chạy (postman-runtime 7.39).
(function () {
  pm.variables.set('__timeLimit', '');
  var E = pm.environment;
  var name = pm.info.requestName || '';
  var method = String(pm.request.method || 'GET').toUpperCase();
  var path = pm.request.url.getPath();
  // Ở pre-request, URL và body vẫn còn {{biến}} chưa thay.
  var rawUrl = pm.request.url.toString();
  var rawBody = pm.request.body && pm.request.body.mode === 'raw' ? String(pm.request.body.raw || '') : '';
  function block(reason) {
    console.warn('[GUARD] Bỏ qua "' + name + '" (' + method + ' ' + path + '): ' + reason);
    pm.execution.skipRequest();
  }
${CANARY_FN.replace(/^\n/, '')}
${HOST_FN.replace(/^\n/, '')}

  // Environment chỉ đọc: mặc định CHẶN, chỉ mở khi đủ cả 3 dấu hiệu Local-Test.
  var envName = String(pm.environment.name || '');
  var readOnly = E.get('envProfile') !== 'local-test' ||
    E.get('readOnlyLock') !== 'false' ||
    /read-?only/i.test(envName);

  if (/\\[EXT\\]/.test(name) && E.get('allowExternal') !== 'true') return block('[EXT] cần allowExternal=true');
  if (/\\[MAIL\\]/.test(name) && E.get('allowMail') !== 'true') return block('[MAIL] cần allowMail=true');

  // Thông tin đăng nhập canary chỉ được gửi bằng POST /auth/login tới host đã xác nhận.
  // Nhận diện theo body (không theo tên request) nên đổi tên request không làm mất lớp chặn.
  if (/\\{\\{\\s*canary(Email|Password)\\s*\\}\\}/.test(rawBody)) {
    if (readOnly) return block('không gửi thông tin canary từ environment chỉ đọc');
    if (!(method === 'POST' && /\\/auth\\/login$/.test(path))) return block('thông tin canary chỉ dùng cho POST /auth/login');
    if (rawUrl.indexOf('{{baseUrl}}/') !== 0) return block('URL gửi thông tin canary phải bắt đầu bằng {{baseUrl}}/');
    if (!hostAllowed(E)) return block('baseUrl không đúng dạng http(s)://host[:port] hoặc host không có trong canaryAllowedHosts: không gửi mật khẩu canary');
  }

  // Chỉ POST /auth/login được miễn; mọi POST/PUT/PATCH/DELETE khác là ghi.
  var isLogin = method === 'POST' && /\\/auth\\/login$/.test(path);
  var isWrite = ['POST', 'PUT', 'PATCH', 'DELETE'].indexOf(method) !== -1 && !isLogin;
  if (isWrite) {
    if (readOnly) return block('environment chỉ đọc (envProfile/readOnlyLock/tên environment)');
    if (E.get('allowWrite') !== 'true') return block('allowWrite khác true');
    if (rawUrl.indexOf('{{baseUrl}}/') !== 0) return block('URL của request ghi phải bắt đầu bằng {{baseUrl}}/');
    var problem = canaryProblem(E);
    if (problem) return block(problem);
  }

  // forgot-password chỉ được gửi tới email .test (không có hộp thư thật).
  if (/\\/auth\\/forgot-password$/.test(path)) {
    var email = '';
    try { email = JSON.parse(pm.variables.replaceIn(pm.request.body.raw)).email || ''; } catch (e) { email = ''; }
    if (!/\\.test$/i.test(String(email).trim())) return block('forgot-password chỉ dùng email có đuôi .test');
  }
})();`;

const COMMON_TEST = `
// Kiểm tra chung cho mọi response.
(function () {
  var limit = Number(pm.variables.get('__timeLimit')) || Number(pm.environment.get('maxResponseTime')) || 1500;
  pm.test('[chung] Thời gian phản hồi < ' + limit + ' ms', function () {
    pm.expect(pm.response.responseTime).to.be.below(limit);
  });
  if (pm.response.code >= 400) {
    var b; try { b = pm.response.json(); } catch (e) { b = undefined; }
    pm.test('[chung] Body lỗi đúng dạng', function () {
      pm.expect(b, 'body JSON').to.be.an('object');
      pm.expect(b).to.have.property('message');
      // OTP / 429: {message, code}; còn lại: {statusCode, message[, error]}
      if (b.code !== undefined) pm.expect(b.code).to.be.a('string');
      else pm.expect(b.statusCode).to.eql(pm.response.code);
    });
  }
})();`;

// ---------------------------------------------------------------- 00 Setup --
const RECIPE_BODY = (title, steps) => ({
  title,
  servings: 2,
  readyInMinutes: 10,
  steps,
  // Không gửi nameEn để không kích hoạt Spoonacular parseIngredients.
  ingredients: [
    { nameVi: 'Trứng gà', quantity: 2, unit: 'quả' },
    { nameVi: 'Hành lá', quantity: 1, unit: 'cây' },
  ],
});

// Pre-request: còn dữ liệu tồn đọng thì bỏ qua request (không đổi biến nào).
const PENDING_SKIP = `
${PENDING_FN.replace(/^\n/, '')}
var __pending = setupPending(pm.environment);
if (__pending.length) {
  console.error('[Setup] DỪNG: ' + __pending.join('; ') + '. Hãy chạy 90 Cleanup trước.');
  pm.execution.skipRequest();
}`;

const setup = folder('00 Setup', 'Chạy đầu tiên. Dừng ngay nếu lần chạy trước chưa dọn xong. Khởi tạo runId, xoá biến cũ, xác minh canary, tạo U1/U2, đăng nhập, sinh token lỗi, tạo công thức dùng chung.', [
  req('S00 Dừng nếu lần chạy trước chưa dọn xong', 'GET', '/', {
    auth: 'none',
    desc: 'Còn mục chưa dọn trong created, còn createdOrphans/cleanupManual, hoặc còn promotedUserId thì Setup dừng (assertion fail, Newman exit khác 0) và KHÔNG xoá biến nào. Hãy chạy 90 Cleanup trước. Không có chế độ tự bỏ qua dữ liệu tồn đọng.',
    test: `
${PENDING_FN.replace(/^\n/, '')}
var pending = setupPending(E);
pm.test('Không còn dữ liệu tồn đọng từ lần chạy trước', function () {
  pm.expect(pending, pending.join('; ')).to.eql([]);
});
if (pending.length) {
  console.error('[Setup] DỪNG: ' + pending.join('; ') + '. Chạy 90 Cleanup với cùng environment rồi chạy lại Setup.');
  pm.execution.setNextRequest(null);
}
st(200);`,
  }),

  req('S01 Khởi tạo runId', 'GET', '/', {
    auth: 'none',
    pre: `
${PENDING_SKIP.replace(/^\n/, '')}
if (!__pending.length) (function () {
  var E = pm.environment;
  var runId = String(Date.now());
  E.set('runId', runId);
  function ymd(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  var day = 24 * 3600 * 1000, now = new Date();
  E.set('planFrom', ymd(now));
  E.set('planTo', ymd(new Date(now.getTime() + 6 * day)));
  E.set('planFar', ymd(new Date(now.getTime() + 31 * day)));   // khoảng 32 ngày
  E.set('planBefore', ymd(new Date(now.getTime() - 1 * day)));
  console.log('runId = ' + runId);
})();`,
    test: `
st(200);
pm.test('Body là "Hello World!"', function () { pm.expect(pm.response.text()).to.eql('Hello World!'); });`,
  }),

  req('S02 Xoá token và ID cũ', 'GET', '/', {
    auth: 'none',
    desc: 'Chỉ chạy khi S00 xác nhận không còn dữ liệu tồn đọng (kiểm tra lại ngay trong pre-request). Khi đó mọi mục cũ trong created đều đã dọn xong hoặc là user/media không xoá được qua API.',
    pre: `
${PENDING_SKIP.replace(/^\n/, '')}
if (!__pending.length) (function () {
  var E = pm.environment;
  var always = ['accessToken', 'user2Token', 'adminToken', 'tamperedToken', 'forgedPayloadToken',
    'u1Id', 'u2Id', 'adminId', 'canaryRunId', 'canaryBaseUrl', 'canaryEnvName', 'canaryVerifiedAt',
    'recipeId2', 'recipeId2Title', 'recipeId2RunId', 'recipeId2Verified', 'recipeId2Deleted',
    'favoriteId', 'favorite2Id', 'reviewId', 'review2Id', 'mealPlanId', 'shoppingItemId',
    'reviewSummaryCount', 'cleanupPath', 'cleanupToken', 'cleanupSource', 'cleanupLoopCount',
    'cleanupVerifiedOwners', 'scanPath', 'scanToken', 'scanQueue', 'scanState', 'resetToken'];
  always.forEach(function (k) { E.set(k, ''); });
  // Chỉ còn user/media (không xoá được qua API) hoặc mục đã dọn: ghi log trước khi bắt đầu lần chạy mới.
  var old = []; try { old = JSON.parse(E.get('created') || '[]'); } catch (e) { old = []; }
  var keep = old.filter(function (x) { return x && (x.type === 'user' || x.type === 'media'); });
  if (keep.length) console.log('[Setup] Lần chạy trước để lại (không xoá được qua API): ' + JSON.stringify(keep.map(function (x) { return { type: x.type, id: x.id, runId: x.runId }; })));
  E.set('created', '[]');
  E.set('invalidToken', 'not.a.jwt');
  // Local-Test: tài khoản U1/U2 và công thức do Setup tạo mới mỗi lần chạy.
  // Shared-ReadOnly: giữ u1Email/u1Password/recipeId do người dùng tự điền.
  if (E.get('envProfile') === 'local-test') {
    ['u1Email', 'u2Email', 'u1Password', 'u2Password', 'recipeId', 'recipeTitle'].forEach(function (k) { E.set(k, ''); });
  }
})();`,
    test: `st(200);`,
  }),

  req('S03 Xác minh canary (login tài khoản canary)', 'POST', '/auth/login', {
    auth: 'none',
    slow: true,
    needs: ['canaryEmail', 'canaryPassword', 'expectedDbMarker'],
    body: { email: '{{canaryEmail}}', password: '{{canaryPassword}}' },
    desc: 'Canary là một tài khoản do NGƯỜI DÙNG tự tạo trên database kiểm thử riêng, có họ tên (name) đúng bằng expectedDbMarker (tối thiểu 12 ký tự). Setup KHÔNG tự tạo canary. Lớp chặn chỉ gửi thông tin canary khi host của baseUrl nằm trong canaryAllowedHosts. Xác minh thành công thì canary có hiệu lực 60 phút, gắn với runId, baseUrl và tên environment hiện tại.',
    test: CANARY_VERIFY,
  }),

  req('S03b Chốt chặn: canary phải hợp lệ khi allowWrite=true', 'GET', '/', {
    auth: 'none',
    desc: 'Phân biệt "chủ ý chỉ đọc" (allowWrite khác true: request ghi bị bỏ qua hợp lệ) với "cấu hình sai" (allowWrite=true nhưng canary không hợp lệ: fail và dừng toàn bộ lần chạy, Newman exit khác 0).',
    test: `
st(200);
${PENDING_FN.replace(/^\n/, '')}
${CANARY_FN.replace(/^\n/, '')}
var pending = setupPending(E);
var wantsWrite = E.get('envProfile') === 'local-test' && E.get('allowWrite') === 'true';
var problem = pending.length ? 'còn dữ liệu tồn đọng: ' + pending.join('; ') : (wantsWrite ? canaryProblem(E) : '');
if (wantsWrite || pending.length) {
  pm.test('Cấu hình ghi hợp lệ: canary đã xác minh cho lần chạy này', function () { pm.expect(problem, problem).to.eql(''); });
  if (problem) {
    console.error('[Setup] DỪNG: allowWrite=true nhưng ' + problem + '. Kiểm tra canaryEmail/canaryPassword/expectedDbMarker/canaryAllowedHosts/baseUrl.');
    pm.execution.setNextRequest(null);
  } else {
    console.log('[MODE] Ghi dữ liệu: canary hợp lệ cho runId ' + E.get('runId') + '.');
  }
} else {
  pm.test('Chế độ chỉ đọc có chủ đích: request ghi sẽ được bỏ qua', function () { pm.expect(E.get('allowWrite')).to.not.eql('true'); });
  console.log('[MODE] Chỉ đọc (envProfile=' + E.get('envProfile') + ', allowWrite=' + E.get('allowWrite') + '): các dòng [GUARD] là bỏ qua hợp lệ.');
}`,
  }),

  req('S04 [W] Tạo U1', 'POST', '/auth/register', {
    auth: 'none',
    slow: true,
    creates: { type: 'user', owner: 'u1', expected: 201, extra: '{ email: b.email, createdAt: b.createdAt, note: "không có API xoá user" }' },
    pre: `
${PENDING_SKIP.replace(/^\n/, '')}
if (!__pending.length) (function () {
  var E = pm.environment, r = E.get('runId');
  function pw() { return 'Qa' + Math.random().toString(36).slice(2, 10) + Math.floor(Math.random() * 90 + 10); }
  E.set('u1Email', 'qa-u1+' + r + '@example.test');
  E.set('u1Password', pw());
})();`,
    body: { email: '{{u1Email}}', password: '{{u1Password}}', name: 'QA U1 {{runId}}' },
    test: `
st(201);
pm.test('Trả user USER, không lộ passwordHash', function () {
  pm.expect(b.id).to.be.a('number');
  pm.expect(b.email).to.eql(E.get('u1Email'));
  pm.expect(b.role).to.eql('USER');
  pm.expect(b).to.not.have.property('passwordHash');
});
if (pm.response.code === 201 && b && b.id) E.set('u1Id', String(b.id));`,
  }),

  req('S05 [W] Tạo U2', 'POST', '/auth/register', {
    auth: 'none',
    slow: true,
    creates: { type: 'user', owner: 'u2', expected: 201, extra: '{ email: b.email, createdAt: b.createdAt, note: "không có API xoá user" }' },
    pre: `
${PENDING_SKIP.replace(/^\n/, '')}
if (!__pending.length) (function () {
  var E = pm.environment, r = E.get('runId');
  function pw() { return 'Qa' + Math.random().toString(36).slice(2, 10) + Math.floor(Math.random() * 90 + 10); }
  E.set('u2Email', 'qa-u2+' + r + '@example.test');
  E.set('u2Password', pw());
})();`,
    body: { email: '{{u2Email}}', password: '{{u2Password}}', name: 'QA U2 {{runId}}' },
    test: `
st(201);
pm.test('Trả user USER', function () { pm.expect(b.role).to.eql('USER'); pm.expect(b).to.not.have.property('passwordHash'); });
if (pm.response.code === 201 && b && b.id) E.set('u2Id', String(b.id));`,
  }),

  req('S06 Đăng nhập U1', 'POST', '/auth/login', {
    auth: 'none',
    slow: true,
    needs: ['u1Email', 'u1Password'],
    body: { email: '{{u1Email}}', password: '{{u1Password}}' },
    test: `
st(200);
pm.test('Có accessToken và user', function () {
  pm.expect(b.accessToken).to.be.a('string');
  pm.expect(b.accessToken.split('.')).to.have.length(3);
  pm.expect(b.user.email).to.eql(String(E.get('u1Email')).trim().toLowerCase());
});
if (pm.response.code === 200) { E.set('accessToken', b.accessToken); E.set('u1Id', String(b.user.id)); }`,
  }),

  req('S07 Đăng nhập U2', 'POST', '/auth/login', {
    auth: 'none',
    slow: true,
    needs: ['u2Email', 'u2Password'],
    body: { email: '{{u2Email}}', password: '{{u2Password}}' },
    test: `
st(200);
pm.test('Có accessToken', function () { pm.expect(b.accessToken).to.be.a('string'); });
if (pm.response.code === 200) { E.set('user2Token', b.accessToken); E.set('u2Id', String(b.user.id)); }`,
  }),

  req('S08 Đăng nhập Admin (bỏ qua nếu chưa có tài khoản)', 'POST', '/auth/login', {
    auth: 'none',
    slow: true,
    needs: ['adminEmail', 'adminPassword'],
    body: { email: '{{adminEmail}}', password: '{{adminPassword}}' },
    test: `
st(200);
var isAdmin = !!(b && b.user && b.user.role === 'ADMIN');
pm.test('Tài khoản có role ADMIN', function () { pm.expect(isAdmin).to.eql(true); });
if (pm.response.code === 200 && isAdmin) { E.set('adminToken', b.accessToken); E.set('adminId', String(b.user.id)); }`,
  }),

  req('S09 Sinh token không hợp lệ (qua GET profile U1)', 'GET', '/auth/profile', {
    test: `
st(200);
pm.test('Profile đúng U1', function () { pm.expect(String(b.id)).to.eql(E.get('u1Id')); });
var CryptoJS = require('crypto-js');
function b64url(s) { return CryptoJS.enc.Base64.stringify(CryptoJS.enc.Utf8.parse(s)).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, ''); }
var token = E.get('accessToken');
var parts = token.split('.');
// Đổi ký tự ĐẦU của chữ ký: cả 6 bit đều mang dữ liệu nên chữ ký chắc chắn khác.
var sig2 = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1);
var tampered = [parts[0], parts[1], sig2].join('.');
// Giữ header + chữ ký cũ, thay payload bằng sub của người khác.
var victim = Number(E.get('adminId') || E.get('u2Id') || 1);
var forged = [parts[0], b64url(JSON.stringify({ sub: victim, rv: 0, iat: Math.floor(Date.now() / 1000) })), parts[2]].join('.');
pm.test('tamperedToken khác token gốc, đủ 3 phần', function () {
  pm.expect(tampered).to.not.eql(token);
  pm.expect(tampered.split('.')).to.have.length(3);
});
pm.test('forgedPayloadToken khác token gốc, đủ 3 phần', function () {
  pm.expect(forged).to.not.eql(token);
  pm.expect(forged.split('.')).to.have.length(3);
});
E.set('tamperedToken', tampered);
E.set('forgedPayloadToken', forged);`,
  }),

  req('S10 [W] Tạo công thức chính (U1)', 'POST', '/recipes', {
    slow: true,
    creates: { type: 'recipe', owner: 'u1', expected: 201, extra: '{ title: b.title }' },
    body: RECIPE_BODY('QA {{runId}} Trứng chiên hành', ['Đập trứng, thêm hành.', 'Chiên vàng hai mặt.']),
    test: `
st(201);
pm.test('Công thức LOCAL mới, tác giả là U1', function () {
  pm.expect(b.id).to.be.a('string');
  pm.expect(b.source).to.eql('LOCAL');
  pm.expect(b.title).to.include(E.get('runId'));
  pm.expect(String(b.author.id)).to.eql(E.get('u1Id'));
  pm.expect(b.rating).to.eql({ average: 0, count: 0 });
  pm.expect(b.favoriteId).to.eql(null);
  pm.expect(b.ingredients).to.have.length(2);
});
if (pm.response.code === 201 && b && b.id) { E.set('recipeId', b.id); E.set('recipeTitle', b.title); }`,
  }),

  req('S11 [W] Tạo công thức phụ (U1, dùng cho Admin/L8)', 'POST', '/recipes', {
    slow: true,
    creates: { type: 'recipe', owner: 'u1', expected: 201, extra: '{ title: b.title }' },
    body: RECIPE_BODY('QA {{runId}} Canh trứng', ['Đun sôi nước.', 'Cho trứng vào khuấy đều.']),
    test: `
st(201);
pm.test('Công thức phụ tạo thành công', function () { pm.expect(b.title).to.include(E.get('runId')); });
if (pm.response.code === 201 && b && b.id) { E.set('recipeId2', b.id); E.set('recipeId2Title', b.title); E.set('recipeId2RunId', E.get('runId')); }`,
  }),
]);

// --------------------------------------------------------------- 01 Health --
const health = folder('01 Health', 'Không cần token.', [
  req('H01 GET / (công khai)', 'GET', '/', {
    auth: 'none',
    test: `st(200);\npm.test('Body là "Hello World!"', function () { pm.expect(pm.response.text()).to.eql('Hello World!'); });`,
  }),
]);

// ----------------------------------------------------------------- 02 Auth --
const NOUSER_A = 'nouser-a+{{runId}}@example.test';
const NOUSER_B = 'nouser-b+{{runId}}@example.test';
const auth = folder('02 Auth', 'A12-A18 là POST công khai nhưng vẫn bị coi là ghi (tăng bộ đếm OTP trong bộ nhớ) nên cần allowWrite.', [
  req('A01 [W] Đăng ký trùng email → 409', 'POST', '/auth/register', {
    creates: { type: 'user', owner: 'anon', expected: 409, extra: "{ email: b.email, createdAt: b.createdAt }" }, auth: 'none', slow: true, needs: ['u1Email'],
    body: { email: '{{u1Email}}', password: 'Duplicate123' },
    test: `st(409);\nmsgHas('Email đã được sử dụng');`,
  }),
  req('A03 [W] Đăng ký dữ liệu sai → 400', 'POST', '/auth/register', {
    creates: { type: 'user', owner: 'anon', expected: 400, extra: "{ email: b.email, createdAt: b.createdAt }" }, auth: 'none',
    body: { email: 'not-an-email', password: 'abc' },
    test: `st(400);\nmsgHas('Email không hợp lệ');\nmsgHas('Mật khẩu tối thiểu 8 ký tự');\nmsgHas('Mật khẩu phải gồm cả chữ cái và chữ số');`,
  }),
  req('A05 Đăng nhập sai mật khẩu → 401', 'POST', '/auth/login', {
    auth: 'none', slow: true, needs: ['u1Email'],
    body: { email: '{{u1Email}}', password: 'WrongPass123' },
    test: `st(401);\nmsgHas('Email hoặc mật khẩu không đúng');`,
  }),
  req('A06 Đăng nhập tài khoản đã xoá mềm → 401 (cần deletedUserEmail)', 'POST', '/auth/login', {
    auth: 'none', slow: true, needs: ['deletedUserEmail', 'deletedUserPassword'],
    body: { email: '{{deletedUserEmail}}', password: '{{deletedUserPassword}}' },
    desc: 'Chỉ có ý nghĩa khi deletedUserPassword là mật khẩu ĐÚNG của tài khoản đã xoá mềm (sai mật khẩu thì vốn đã 401).',
    test: `st(401);\nmsgHas('Email hoặc mật khẩu không đúng');`,
  }),
  req('A07 Đăng nhập thiếu mật khẩu → 400', 'POST', '/auth/login', {
    auth: 'none',
    body: { email: 'someone@example.test' },
    test: `st(400);\nmsgHas('Vui lòng nhập mật khẩu');`,
  }),
  req('A08 Xem profile', 'GET', '/auth/profile', {
    test: `
st(200);
pm.test('Đúng user đang đăng nhập, không lộ passwordHash', function () {
  pm.expect(String(b.id)).to.eql(E.get('u1Id'));
  ['id', 'email', 'name', 'avatarUrl', 'role', 'createdAt'].forEach(function (k) { pm.expect(b).to.have.property(k); });
  pm.expect(b).to.not.have.property('passwordHash');
});`,
  }),
  req('A09 [W] Sửa họ tên', 'PATCH', '/auth/profile', {
    body: { name: 'QA U1 {{runId}} (đã sửa)' },
    test: `st(200);\npm.test('Họ tên mới', function () { pm.expect(b.name).to.eql('QA U1 ' + E.get('runId') + ' (đã sửa)'); });`,
  }),
  req('A10 [W] Sửa profile body rỗng → 400', 'PATCH', '/auth/profile', {
    body: {},
    test: `st(400);\nmsgHas('Không có thông tin để cập nhật');`,
  }),
  req('A11 [W] Sửa avatarUrl sai → 400', 'PATCH', '/auth/profile', {
    body: { avatarUrl: 'not-a-url' },
    test: `st(400);\nmsgHas('Ảnh đại diện không hợp lệ');`,
  }),
  req('A12 [W] Quên mật khẩu, email không tồn tại → 200 trung lập', 'POST', '/auth/forgot-password', {
    auth: 'none', needs: ['runId'],
    body: { email: NOUSER_A },
    desc: 'Email không tồn tại: không ghi DB, không gửi mail, nhưng tăng bộ đếm trong bộ nhớ (vì vậy dùng email riêng, khác A14).',
    test: `st(200);\npm.test('Thông báo trung lập', function () { pm.expect(b.message).to.eql('Nếu email tồn tại, mã xác nhận đã được gửi'); });`,
  }),
  req('A13 [W] Quên mật khẩu, email sai định dạng → 400', 'POST', '/auth/forgot-password', {
    auth: 'none',
    body: { email: 'not-an-email.test' },
    test: `st(400);\nmsgHas('Email không hợp lệ');`,
  }),
  ...[1, 2, 3].map((n) => req(`A14-${n} [W] Giới hạn OTP: lần ${n} → 200`, 'POST', '/auth/forgot-password', {
    auth: 'none', needs: ['runId'],
    body: { email: NOUSER_B },
    test: `st(200);`,
  })),
  req('A14-4 [W] Giới hạn OTP: lần 4 (chữ HOA) → 429', 'POST', '/auth/forgot-password', {
    auth: 'none', needs: ['runId'],
    body: { email: 'NOUSER-B+{{runId}}@EXAMPLE.TEST' },
    desc: 'DTO trim + lowercase email nên dùng chung bộ đếm với A14-1..3. Bộ đếm nằm trong bộ nhớ: khởi động lại server thì về 0; chạy nhiều instance thì kết quả không xác định.',
    test: `st(429);\npm.test('code OTP_TOO_MANY_REQUESTS, không có statusCode', function () {\n  pm.expect(b.code).to.eql('OTP_TOO_MANY_REQUESTS');\n  pm.expect(b).to.not.have.property('statusCode');\n});`,
  }),
  req('A15 [W] Xác thực OTP, email không tồn tại → 400 OTP_EXPIRED', 'POST', '/auth/verify-reset-otp', {
    auth: 'none', needs: ['runId'],
    body: { email: NOUSER_A, otp: '123456' },
    test: `st(400);\npm.test('code OTP_EXPIRED', function () { pm.expect(b.code).to.eql('OTP_EXPIRED'); });`,
  }),
  req('A16 [W] Xác thực OTP sai định dạng → 400', 'POST', '/auth/verify-reset-otp', {
    auth: 'none',
    body: { email: 'someone@example.test', otp: '12ab' },
    test: `st(400);\nmsgHas('Mã xác thực gồm đúng 6 chữ số');\npm.test('Lỗi validation, không có code', function () { pm.expect(b).to.not.have.property('code'); });`,
  }),
  req('A17 [W] Đặt lại mật khẩu với resetToken rác → 401', 'POST', '/auth/reset-password', {
    auth: 'none',
    body: { resetToken: 'not-a-reset-token', newPassword: 'NewPass123' },
    test: `st(401);\nmsgHas('Phiên đặt lại mật khẩu đã hết hạn. Vui lòng thực hiện lại từ đầu');`,
  }),
  req('A18 [W] Đặt lại mật khẩu, mật khẩu mới quá ngắn → 400', 'POST', '/auth/reset-password', {
    auth: 'none',
    body: { resetToken: 'x', newPassword: 'abc' },
    test: `st(400);\nmsgHas('Mật khẩu tối thiểu 8 ký tự');`,
  }),
]);

// -------------------------------------------------------------- 03 Recipes --
const recipes = folder('03 Recipes', 'Dùng recipeId do 00 Setup tạo. Tìm kiếm có thể gọi Spoonacular nên nằm ở 99; ở đây chỉ có case tìm kiếm bị validation chặn.', [
  req('R02 [W] Tạo công thức thiếu dữ liệu → 400', 'POST', '/recipes', {
    creates: { type: 'recipe', owner: 'u1', expected: 400, extra: "{ title: b.title }" }, 
    body: { title: '', servings: 0, steps: [], ingredients: [] },
    test: `st(400);\nmsgHas('Tên món là bắt buộc');\nmsgHas('Số khẩu phần phải từ 1 trở lên');\nmsgHas('Cần ít nhất 1 bước thực hiện');\nmsgHas('Cần ít nhất 1 nguyên liệu');`,
  }),
  req('R03 Chi tiết công thức LOCAL', 'GET', '/recipes/{{recipeId}}', {
    needs: ['recipeId'], query: [['source', 'LOCAL']],
    test: `
st(200);
pm.test('Đúng công thức, đủ trường', function () {
  pm.expect(String(b.id)).to.eql(E.get('recipeId'));
  pm.expect(b.source).to.eql('LOCAL');
  ['ingredients', 'steps', 'nutrition', 'nutritionCoverage', 'author', 'rating', 'favoriteId'].forEach(function (k) { pm.expect(b).to.have.property(k); });
  pm.expect([null, 'FULL', 'PARTIAL', 'NONE']).to.include(b.nutritionCoverage);
  if (E.get('recipeTitle')) pm.expect(b.title).to.eql(E.get('recipeTitle'));
});`,
  }),
  req('R04a Chi tiết thiếu source → 400', 'GET', '/recipes/{{recipeId}}', { needs: ['recipeId'], test: `st(400);` }),
  req('R04b Chi tiết source=ABC → 400', 'GET', '/recipes/{{recipeId}}', { needs: ['recipeId'], query: [['source', 'ABC']], test: `st(400);` }),
  req('R05a Chi tiết id không tồn tại → 404', 'GET', '/recipes/{{notFoundId}}', {
    query: [['source', 'LOCAL']], test: `st(404);\nmsgHas('Không tìm thấy công thức');`,
  }),
  req('R05b Chi tiết id "abc" → 404', 'GET', '/recipes/abc', {
    query: [['source', 'LOCAL']], test: `st(404);\nmsgHas('Không tìm thấy công thức');`,
  }),
  req('R06 Công thức của tôi có món vừa tạo', 'GET', '/recipes/mine', {
    needs: ['recipeId'],
    test: `st(200);\npm.test('data chứa recipeId', function () { pm.expect(ids(b.data)).to.include(E.get('recipeId')); pm.expect(b.meta).to.have.property('hasMore'); });`,
  }),
  req('R07 Tìm kiếm không có name/ingredients → 400', 'GET', '/recipes/search', {
    test: `st(400);\nmsgHas('Vui lòng nhập tên món hoặc chọn ít nhất 1 nguyên liệu');`,
  }),
  req('R08a Tìm kiếm limit=0 → 400', 'GET', '/recipes/search', { query: [['name', 'trứng'], ['limit', '0']], test: `st(400);` }),
  req('R08b Tìm kiếm limit=21 → 400', 'GET', '/recipes/search', { query: [['name', 'trứng'], ['limit', '21']], test: `st(400);` }),
  req('R10 Món phổ biến', 'GET', '/recipes/popular', {
    test: `st(200);\npm.test('Tối đa 5 món, không phân trang', function () {\n  pm.expect(b.data).to.be.an('array');\n  pm.expect(b.data.length).to.be.at.most(5);\n  pm.expect(b.meta.nextCursor).to.eql(null);\n});`,
  }),
  req('R11 Công thức của tôi limit=51 → 400', 'GET', '/recipes/mine', { query: [['limit', '51']], test: `st(400);` }),
  req('R12 [W] U1 sửa tên công thức', 'PATCH', '/recipes/{{recipeId}}', {
    needs: ['recipeId'],
    body: { title: 'QA {{runId}} Trứng chiên hành (đã sửa)' },
    test: `st(200);\npm.test('Tên mới', function () { pm.expect(b.title).to.eql('QA ' + E.get('runId') + ' Trứng chiên hành (đã sửa)'); });\nif (pm.response.code === 200) E.set('recipeTitle', b.title);`,
  }),
  req('R13 [W] U2 sửa công thức của U1 → 403', 'PATCH', '/recipes/{{recipeId}}', {
    auth: 'u2', needs: ['recipeId'], body: { title: 'Không được sửa' },
    test: `st(403);\nmsgHas('Bạn không có quyền với công thức này');`,
  }),
  req('R14 [W] Sửa công thức không tồn tại → 404', 'PATCH', '/recipes/{{notFoundId}}', {
    body: { title: 'Không tồn tại' }, test: `st(404);`,
  }),
  req('R15 [W] U2 xoá công thức của U1 → 403', 'DELETE', '/recipes/{{recipeId}}', {
    auth: 'u2', needs: ['recipeId'],
    test: `st(403);\nmsgHas('Bạn không có quyền với công thức này');`,
  }),
]);

// ------------------------------------------------------------ 04 Favorites --
const favorites = folder('04 Favorites', 'DELETE luôn trả 204 kể cả khi không xoá gì: quyền sở hữu được kiểm tra bằng GET lại.', [
  req('F01 [W] Lưu yêu thích', 'POST', '/favorites', {
    needs: ['recipeId'], creates: { type: 'favorite', owner: 'u1', expected: 201 }, 
    body: { recipeId: '{{recipeId}}', source: 'LOCAL' },
    test: `st(201);\npm.test('Đúng công thức', function () { pm.expect(b.recipeId).to.eql(E.get('recipeId')); pm.expect(b.source).to.eql('LOCAL'); });\nif (pm.response.code === 201 && b && b.id) E.set('favoriteId', String(b.id));`,
  }),
  req('F02 [W] Lưu lại lần nữa → cùng id', 'POST', '/favorites', {
    creates: { type: 'favorite', owner: 'u1', expected: 201 }, 
    needs: ['recipeId', 'favoriteId'],
    body: { recipeId: '{{recipeId}}', source: 'LOCAL' },
    test: `st(201);\npm.test('Không tạo dòng mới', function () { pm.expect(String(b.id)).to.eql(E.get('favoriteId')); });`,
  }),
  req('F03 Chi tiết công thức có favoriteId', 'GET', '/recipes/{{recipeId}}', {
    needs: ['recipeId', 'favoriteId'], query: [['source', 'LOCAL']],
    test: `st(200);\npm.test('favoriteId khớp', function () { pm.expect(String(b.favoriteId)).to.eql(E.get('favoriteId')); });`,
  }),
  req('F04 Danh sách yêu thích', 'GET', '/favorites', {
    needs: ['favoriteId'],
    test: `st(200);\npm.test('Chứa favoriteId', function () { pm.expect(ids(b.data)).to.include(E.get('favoriteId')); });`,
  }),
  req('F05 [W] SPOONACULAR thiếu titleSnapshot → 400', 'POST', '/favorites', {
    creates: { type: 'favorite', owner: 'u1', expected: 400 }, 
    body: { recipeId: '715538', source: 'SPOONACULAR' },
    test: `st(400);\nmsgHas('Thiếu tên công thức (titleSnapshot) cho nguồn SPOONACULAR');`,
  }),
  req('F06 [W] LOCAL không tồn tại → 404', 'POST', '/favorites', {
    creates: { type: 'favorite', owner: 'u1', expected: 404 }, 
    body: { recipeId: '{{notFoundId}}', source: 'LOCAL' },
    test: `st(404);\nmsgHas('Không tìm thấy công thức');`,
  }),
  req('F07 [W] source sai → 400', 'POST', '/favorites', {
    creates: { type: 'favorite', owner: 'u1', expected: 400 }, 
    needs: ['recipeId'], body: { recipeId: '{{recipeId}}', source: 'ABC' }, test: `st(400);`,
  }),
  req('F08a [W] U2 xoá yêu thích của U1 → 204', 'DELETE', '/favorites/{{favoriteId}}', {
    auth: 'u2', needs: ['favoriteId'], test: `st(204);`,
  }),
  req('F08b U1 vẫn còn mục yêu thích', 'GET', '/favorites', {
    needs: ['favoriteId'],
    test: `st(200);\npm.test('Mục của U1 không bị U2 xoá', function () { pm.expect(ids(b.data)).to.include(E.get('favoriteId')); });`,
  }),
  req('F09 [W] Xoá id "abc" → 400', 'DELETE', '/favorites/abc', { test: `st(400);` }),
  req('F10a [W] U1 bỏ yêu thích', 'DELETE', '/favorites/{{favoriteId}}', {
    needs: ['favoriteId'], track: true,
    test: `st(204);\nif (pm.response.code === 204) markDone('favorite', E.get('favoriteId'));`,
  }),
  req('F10b Chi tiết công thức favoriteId = null', 'GET', '/recipes/{{recipeId}}', {
    needs: ['recipeId'], query: [['source', 'LOCAL']],
    test: `st(200);\npm.test('favoriteId null', function () { pm.expect(b.favoriteId).to.eql(null); });`,
  }),
]);

// -------------------------------------------------------------- 05 Reviews --
const RV = '/recipes/{{recipeId}}/reviews';
const reviews = folder('05 Reviews', 'POST trả 200 (upsert). Danh sách theo công thức: mine tách riêng, data không chứa đánh giá của chính mình.', [
  req('V01 [W] U1 đánh giá 5 sao', 'POST', RV, {
    needs: ['recipeId'], query: [['source', 'LOCAL']],
    creates: { type: 'review', owner: 'u1', expected: 200, pick: "E.get('recipeId')", extra: "{ source: 'LOCAL', reviewId: b && b.review && b.review.id }" }, 
    body: { rating: 5, comment: 'Ngon, QA {{runId}}' },
    test: `
st(200);
pm.test('review + summary', function () {
  pm.expect(b.review.rating).to.eql(5);
  pm.expect(b.summary.count).to.be.at.least(1);
});
if (pm.response.code === 200 && b && b.review) E.set('reviewId', String(b.review.id));`,
  }),
  req('V02 [W] U1 sửa thành 3 sao → cùng id', 'POST', RV, {
    creates: { type: 'review', owner: 'u1', expected: 200, pick: "E.get('recipeId')", extra: "{ source: 'LOCAL' }" }, 
    needs: ['recipeId', 'reviewId'], query: [['source', 'LOCAL']],
    body: { rating: 3, comment: 'Sửa lại, QA {{runId}}' },
    test: `st(200);\npm.test('Cùng review, rating mới', function () { pm.expect(String(b.review.id)).to.eql(E.get('reviewId')); pm.expect(b.review.rating).to.eql(3); });`,
  }),
  req('V03 U1 xem đánh giá: mine là của mình', 'GET', RV, {
    needs: ['recipeId', 'reviewId'], query: [['source', 'LOCAL']],
    test: `
st(200);
pm.test('mine = review U1, data không chứa review U1', function () {
  pm.expect(String(b.mine.id)).to.eql(E.get('reviewId'));
  pm.expect(ids(b.data)).to.not.include(E.get('reviewId'));
});
if (pm.response.code === 200) E.set('reviewSummaryCount', String(b.summary.count));`,
  }),
  req('V04 U2 xem đánh giá: thấy review U1 trong data', 'GET', RV, {
    auth: 'u2', needs: ['recipeId', 'reviewId'], query: [['source', 'LOCAL']],
    test: `
st(200);
pm.test('mine null, data chứa review U1, summary như V03', function () {
  pm.expect(b.mine).to.eql(null);
  pm.expect(ids(b.data)).to.include(E.get('reviewId'));
  if (E.get('reviewSummaryCount')) pm.expect(String(b.summary.count)).to.eql(E.get('reviewSummaryCount'));
});`,
  }),
  req('V05a [W] rating 6 → 400', 'POST', RV, { creates: { type: 'review', owner: 'u1', expected: 400, pick: "E.get('recipeId')", extra: "{ source: 'LOCAL' }" }, needs: ['recipeId'], query: [['source', 'LOCAL']], body: { rating: 6 }, test: `st(400);` }),
  req('V05b [W] rating dạng chuỗi → 400', 'POST', RV, { creates: { type: 'review', owner: 'u1', expected: 400, pick: "E.get('recipeId')", extra: "{ source: 'LOCAL' }" }, needs: ['recipeId'], query: [['source', 'LOCAL']], body: { rating: '5' }, test: `st(400);` }),
  req('V06 [W] thiếu source → 400', 'POST', RV, { creates: { type: 'review', owner: 'u1', expected: 400, pick: "E.get('recipeId')", extra: "{ source: 'LOCAL' }" }, needs: ['recipeId'], body: { rating: 4 }, test: `st(400);` }),
  req('V07 [W] SPOONACULAR thiếu titleSnapshot → 400', 'POST', '/recipes/715538/reviews', {
    creates: { type: 'review', owner: 'u1', expected: 400, pick: "'715538'", extra: "{ source: 'SPOONACULAR' }" }, 
    query: [['source', 'SPOONACULAR']], body: { rating: 4 },
    test: `st(400);\nmsgHas('Thiếu tên công thức (titleSnapshot) cho nguồn SPOONACULAR');`,
  }),
  req('V08 [W] LOCAL không tồn tại → 404', 'POST', '/recipes/{{notFoundId}}/reviews', {
    creates: { type: 'review', owner: 'u1', expected: 404, pick: "E.get('notFoundId')", extra: "{ source: 'LOCAL' }" }, 
    query: [['source', 'LOCAL']], body: { rating: 4 }, test: `st(404);\nmsgHas('Không tìm thấy công thức');`,
  }),
  req('V09 Đánh giá của tôi', 'GET', '/reviews/mine', {
    needs: ['reviewId'],
    test: `st(200);\npm.test('Chứa review U1', function () { pm.expect(ids(b.data)).to.include(E.get('reviewId')); });`,
  }),
  req('V10 [W] U2 xoá (chưa từng đánh giá) → 404', 'DELETE', RV, {
    auth: 'u2', needs: ['recipeId'], query: [['source', 'LOCAL']],
    test: `st(404);\nmsgHas('Không tìm thấy đánh giá');`,
  }),
  req('V11a [W] U1 xoá đánh giá', 'DELETE', RV, {
    needs: ['recipeId', 'reviewId'], query: [['source', 'LOCAL']], track: true,
    test: `st(204);\nif (pm.response.code === 204) markDone('review', E.get('recipeId'), 'u1', 'LOCAL');`,
  }),
  req('V11b [W] U1 xoá lần nữa → 404', 'DELETE', RV, {
    needs: ['recipeId'], query: [['source', 'LOCAL']], test: `st(404);`,
  }),
]);

// ------------------------------------------------------------ 06 Meal Plans --
const MP = (from, to) => [['from', from], ['to', to]];
const mealPlans = folder('06 Meal Plans', 'Ngày tính từ ngày chạy (planFrom = hôm nay). Khoảng xem tối đa 31 ngày.', [
  req('M01 [W] Thêm món vào kế hoạch', 'POST', '/meal-plan', {
    needs: ['recipeId', 'planFrom'], creates: { type: 'mealPlan', owner: 'u1', expected: 201 }, 
    body: { date: '{{planFrom}}', mealSlot: 'lunch', recipeId: '{{recipeId}}', source: 'LOCAL' },
    test: `st(201);\npm.test('Ngày, buổi, công thức đúng', function () {\n  pm.expect(b.date).to.eql(E.get('planFrom'));\n  pm.expect(b.mealSlot).to.eql('lunch');\n  pm.expect(b.recipeId).to.eql(E.get('recipeId'));\n});\nif (pm.response.code === 201 && b && b.id) E.set('mealPlanId', String(b.id));`,
  }),
  req('M02 Xem kế hoạch theo khoảng ngày', 'GET', '/meal-plan', {
    needs: ['planFrom', 'planTo'], query: MP('{{planFrom}}', '{{planTo}}'),
    test: `st(200);\npm.test('Mảng chứa mealPlanId', function () { pm.expect(b).to.be.an('array'); if (E.get('mealPlanId')) pm.expect(ids(b)).to.include(E.get('mealPlanId')); });`,
  }),
  req('M03a from > to → 400', 'GET', '/meal-plan', {
    needs: ['planFrom', 'planBefore'], query: MP('{{planFrom}}', '{{planBefore}}'),
    test: `st(400);\nmsgHas('from phải trước hoặc bằng to');`,
  }),
  req('M03b Khoảng 32 ngày → 400', 'GET', '/meal-plan', {
    needs: ['planFrom', 'planFar'], query: MP('{{planFrom}}', '{{planFar}}'),
    test: `st(400);\nmsgHas('Chỉ xem được tối đa 31 ngày mỗi lần');`,
  }),
  req('M03c Ngày không tồn tại 2026-02-30 → 400', 'GET', '/meal-plan', { query: MP('2026-02-30', '2026-03-01'), test: `st(400);` }),
  req('M03d Sai định dạng 14/12/2026 → 400', 'GET', '/meal-plan', { query: MP('14/12/2026', '20/12/2026'), test: `st(400);` }),
  req('M03e Thiếu to → 400', 'GET', '/meal-plan', { needs: ['planFrom'], query: [['from', '{{planFrom}}']], test: `st(400);` }),
  req('M04a [W] mealSlot=snack → 400', 'POST', '/meal-plan', {
    creates: { type: 'mealPlan', owner: 'u1', expected: 400 }, 
    needs: ['recipeId', 'planFrom'],
    body: { date: '{{planFrom}}', mealSlot: 'snack', recipeId: '{{recipeId}}', source: 'LOCAL' },
    test: `st(400);\nmsgHas('Buổi ăn phải là breakfast, lunch hoặc dinner');`,
  }),
  req('M04b [W] Ngày không tồn tại → 400', 'POST', '/meal-plan', {
    creates: { type: 'mealPlan', owner: 'u1', expected: 400 }, 
    needs: ['recipeId'],
    body: { date: '2026-02-30', mealSlot: 'lunch', recipeId: '{{recipeId}}', source: 'LOCAL' },
    test: `st(400);`,
  }),
  req('M04c [W] SPOONACULAR thiếu titleSnapshot → 400', 'POST', '/meal-plan', {
    creates: { type: 'mealPlan', owner: 'u1', expected: 400 }, 
    needs: ['planFrom'],
    body: { date: '{{planFrom}}', mealSlot: 'dinner', recipeId: '715538', source: 'SPOONACULAR' },
    test: `st(400);\nmsgHas('Vui lòng gửi titleSnapshot cho công thức Spoonacular');`,
  }),
  req('M04d [W] LOCAL không tồn tại → 404', 'POST', '/meal-plan', {
    creates: { type: 'mealPlan', owner: 'u1', expected: 404 }, 
    needs: ['planFrom'],
    body: { date: '{{planFrom}}', mealSlot: 'dinner', recipeId: '{{notFoundId}}', source: 'LOCAL' },
    test: `st(404);\nmsgHas('Không tìm thấy công thức');`,
  }),
  req('M05 [W] U1 đổi sang công thức phụ', 'PATCH', '/meal-plan/{{mealPlanId}}', {
    needs: ['mealPlanId', 'recipeId2'],
    body: { recipeId: '{{recipeId2}}', source: 'LOCAL' },
    test: `st(200);\npm.test('Đổi công thức, giữ ngày và buổi', function () {\n  pm.expect(b.recipeId).to.eql(E.get('recipeId2'));\n  pm.expect(b.date).to.eql(E.get('planFrom'));\n  pm.expect(b.mealSlot).to.eql('lunch');\n});`,
  }),
  req('M06a [W] U2 sửa kế hoạch của U1 → 403', 'PATCH', '/meal-plan/{{mealPlanId}}', {
    auth: 'u2', needs: ['mealPlanId', 'recipeId'], body: { recipeId: '{{recipeId}}', source: 'LOCAL' },
    test: `st(403);\nmsgHas('Bạn không có quyền thay đổi kế hoạch của người khác');`,
  }),
  req('M06b [W] Sửa id không tồn tại → 404', 'PATCH', '/meal-plan/{{notFoundId}}', {
    needs: ['recipeId'], body: { recipeId: '{{recipeId}}', source: 'LOCAL' },
    test: `st(404);\nmsgHas('Không tìm thấy món trong kế hoạch');`,
  }),
  req('M06c [W] Sửa id "abc" → 400', 'PATCH', '/meal-plan/abc', {
    needs: ['recipeId'], body: { recipeId: '{{recipeId}}', source: 'LOCAL' }, test: `st(400);`,
  }),
  req('M07a [W] U2 xoá kế hoạch của U1 → 403', 'DELETE', '/meal-plan/{{mealPlanId}}', {
    auth: 'u2', needs: ['mealPlanId'], test: `st(403);`,
  }),
  req('M07b [W] U1 xoá', 'DELETE', '/meal-plan/{{mealPlanId}}', {
    needs: ['mealPlanId'], track: true,
    test: `st(204);\nif (pm.response.code === 204) markDone('mealPlan', E.get('mealPlanId'));`,
  }),
  req('M07c [W] U1 xoá lần nữa → 404', 'DELETE', '/meal-plan/{{mealPlanId}}', { needs: ['mealPlanId'], test: `st(404);` }),
]);

// --------------------------------------------------------- 07 Shopping Items --
const shopping = folder('07 Shopping Items', 'Chỉ nhánh LOCAL. from-recipe SPOONACULAR gọi Spoonacular nên nằm ở 99. Sửa mục của người khác trả 404 (không phải 403).', [
  req('S01 [W] Thêm mục mua sắm', 'POST', '/shopping-items', {
    needs: ['runId'], creates: { type: 'shoppingItem', owner: 'u1', expected: 201 }, 
    body: { name: 'Trứng QA {{runId}}', quantity: '10 quả' },
    test: `st(201);\npm.test('Mục mới chưa mua', function () { pm.expect(b.name).to.eql('Trứng QA ' + E.get('runId')); pm.expect(b.checked).to.eql(false); });\nif (pm.response.code === 201 && b && b.id) E.set('shoppingItemId', String(b.id));`,
  }),
  req('S02 [W] Tên rỗng → 400', 'POST', '/shopping-items', {
    creates: { type: 'shoppingItem', owner: 'u1', expected: 400 }, 
    body: { name: '' }, test: `st(400);\nmsgHas('Vui lòng nhập tên nguyên liệu');`,
  }),
  req('S03 Danh sách mua sắm', 'GET', '/shopping-items', {
    needs: ['shoppingItemId'],
    test: `st(200);\npm.test('Mảng (không phân trang) chứa mục vừa thêm', function () { pm.expect(b).to.be.an('array'); pm.expect(ids(b)).to.include(E.get('shoppingItemId')); });`,
  }),
  req('S04 [W] Đánh dấu đã mua', 'PATCH', '/shopping-items/{{shoppingItemId}}', {
    needs: ['shoppingItemId'], body: { checked: true },
    test: `st(200);\npm.test('checked = true', function () { pm.expect(b.checked).to.eql(true); });`,
  }),
  req('S05a [W] Sửa body rỗng → 400', 'PATCH', '/shopping-items/{{shoppingItemId}}', {
    needs: ['shoppingItemId'], body: {}, test: `st(400);\nmsgHas('Không có thông tin để cập nhật');`,
  }),
  req('S05b [W] checked dạng chuỗi → 400', 'PATCH', '/shopping-items/{{shoppingItemId}}', {
    needs: ['shoppingItemId'], body: { checked: 'yes' }, test: `st(400);\nmsgHas('Trạng thái đã mua phải là true hoặc false');`,
  }),
  req('S06 [W] U2 sửa mục của U1 → 404', 'PATCH', '/shopping-items/{{shoppingItemId}}', {
    auth: 'u2', needs: ['shoppingItemId'], body: { checked: false },
    test: `st(404);\nmsgHas('Không tìm thấy mục mua sắm');`,
  }),
  req('S07 [W] Thêm nguyên liệu từ công thức LOCAL', 'POST', '/shopping-items/from-recipe/{{recipeId}}', {
    needs: ['recipeId'], query: [['source', 'LOCAL']],
    creates: { type: 'shoppingItem', owner: 'u1', expected: 201, pick: "b.map(function (x) { return x.id; })" }, 
    test: `
st(201);
pm.test('Mỗi nguyên liệu thành một dòng, gắn công thức nguồn', function () {
  pm.expect(b).to.be.an('array').with.length(2);
  b.forEach(function (x) { pm.expect(x.sourceRecipeId).to.eql(E.get('recipeId')); pm.expect(x.source).to.eql('LOCAL'); });
});`,
  }),
  req('S08a [W] from-recipe không tồn tại → 404', 'POST', '/shopping-items/from-recipe/{{notFoundId}}', {
    creates: { type: 'shoppingItem', owner: 'u1', expected: 404, pick: "b.map(function (x) { return x.id; })" }, 
    query: [['source', 'LOCAL']], test: `st(404);\nmsgHas('Không tìm thấy công thức');`,
  }),
  req('S08b [W] from-recipe thiếu source → 400', 'POST', '/shopping-items/from-recipe/{{recipeId}}', {
    creates: { type: 'shoppingItem', owner: 'u1', expected: 400, pick: "b.map(function (x) { return x.id; })" }, 
    needs: ['recipeId'], test: `st(400);`,
  }),
  req('S09a [W] U2 xoá mục của U1 → 204', 'DELETE', '/shopping-items/{{shoppingItemId}}', {
    auth: 'u2', needs: ['shoppingItemId'], test: `st(204);`,
  }),
  req('S09b U1 vẫn còn mục', 'GET', '/shopping-items', {
    needs: ['shoppingItemId'],
    test: `st(200);\npm.test('Mục của U1 không bị U2 xoá', function () { pm.expect(ids(b)).to.include(E.get('shoppingItemId')); });`,
  }),
]);

// ------------------------------------------------------ 08 Ingredients + Media --
const ingredientsMedia = folder('08 Ingredients + Media', 'ME01/ME02 bị chặn trước khi gọi Cloudinary. Upload ảnh thật nằm ở 99.', [
  req('I01 Gợi ý nguyên liệu "trứng"', 'GET', '/ingredients/autocomplete', {
    query: [['q', 'trứng']],
    test: `st(200);\npm.test('Mảng tối đa 10 phần tử, đúng trường', function () {\n  pm.expect(b).to.be.an('array');\n  pm.expect(b.length).to.be.at.most(10);\n  b.forEach(function (x) { ['id', 'nameVi', 'nameEn', 'commonUnit'].forEach(function (k) { pm.expect(x).to.have.property(k); }); });\n});`,
  }),
  req('I02 q rỗng → []', 'GET', '/ingredients/autocomplete', {
    query: [['q', '']], test: `st(200);\npm.test('Mảng rỗng', function () { pm.expect(b).to.eql([]); });`,
  }),
  req('I03a limit=0 → 400', 'GET', '/ingredients/autocomplete', { query: [['q', 'a'], ['limit', '0']], test: `st(400);\nmsgHas('limit phải từ 1 trở lên');` }),
  req('I03b limit=50 → tối đa 10', 'GET', '/ingredients/autocomplete', {
    query: [['q', 'a'], ['limit', '50']], test: `st(200);\npm.test('Bị chặn ở 10 phần tử', function () { pm.expect(b.length).to.be.at.most(10); });`,
  }),
  req('ME01 [W] Upload không có file → 400', 'POST', '/media/images', {
    creates: { type: 'media', owner: 'u1', expected: 400, pick: "b.url" }, 
    formdata: [{ key: 'note', value: 'khong-co-file', type: 'text' }],
    test: `st(400);\nmsgHas('Chưa chọn ảnh để tải lên');`,
  }),
  req('ME02 [W] Upload file .txt → 400', 'POST', '/media/images', {
    creates: { type: 'media', owner: 'u1', expected: 400, pick: "b.url" }, 
    formdata: [{ key: 'file', type: 'file', src: 'fixtures/not-an-image.txt' }],
    desc: 'Newman: chạy từ thư mục backend/postman hoặc truyền --working-dir backend/postman. Postman Desktop: chọn lại file fixtures/not-an-image.txt nếu báo thiếu file.',
    test: `st(400);\nmsgHas('Ảnh phải có định dạng JPEG, PNG hoặc WebP');`,
  }),
]);

// --------------------------------------------------------------- 09 Admin --
// Pre-request chung của L8-5..L8-7: chỉ chạy khi L8-4 đã xoá công thức phụ (204) trong lần chạy hiện tại.
// recipeId2Deleted được S02 xoá đầu mỗi lần chạy và chỉ L8-4 đặt (= runId) khi nhận 204.
const L8_AFTER_DELETE = `
if (pm.environment.get('recipeId2Deleted') !== pm.environment.get('runId')) {
  console.warn('[SKIP] "' + pm.info.requestName + '": L8-4 chưa xoá công thức phụ thành công trong lần chạy này (bị bỏ qua hoặc không trả 204).');
  pm.execution.skipRequest();
}`;
const admin = folder('09 Admin', 'Cần adminToken (00 Setup, S08). Không có thì các request tự bỏ qua. Chỉ thao tác trên U1/U2 và công thức của lần chạy hiện tại.', [
  req('AD01 U1 vào /admin/users → 403', 'GET', '/admin/users', {
    test: `st(403);\nmsgHas('Bạn không có quyền thực hiện thao tác này');`,
  }),
  req('AD02 Admin tìm user theo runId', 'GET', '/admin/users', {
    auth: 'admin', needs: ['runId', 'u1Id', 'u2Id'], query: [['q', '{{runId}}']],
    test: `st(200);\npm.test('Thấy U1 và U2 của lần chạy', function () {\n  pm.expect(ids(b.data)).to.include(E.get('u1Id'));\n  pm.expect(ids(b.data)).to.include(E.get('u2Id'));\n  pm.expect(b.meta).to.have.property('hasMore');\n});`,
  }),
  req('AD03 [W] Admin tự đổi role của mình → 400', 'PATCH', '/admin/users/{{adminId}}/role', {
    auth: 'admin', needs: ['adminId'], body: { role: 'USER' },
    test: `st(400);\nmsgHas('Không thể tự đổi vai trò của chính mình');`,
  }),
  req('AD04a [W] Đổi role user không tồn tại → 404', 'PATCH', '/admin/users/{{notFoundId}}/role', {
    auth: 'admin', body: { role: 'USER' }, test: `st(404);\nmsgHas('Không tìm thấy người dùng');`,
  }),
  req('AD04b [W] role ROOT → 400', 'PATCH', '/admin/users/{{u2Id}}/role', {
    auth: 'admin', needs: ['u2Id'], body: { role: 'ROOT' }, test: `st(400);\nmsgHas('Vai trò phải là USER hoặc ADMIN');`,
  }),
  req('AD04c [W] id "abc" → 400', 'PATCH', '/admin/users/abc/role', { auth: 'admin', body: { role: 'USER' }, test: `st(400);` }),
  req('AD05a [W] Nâng U2 lên ADMIN (tạm thời)', 'PATCH', '/admin/users/{{u2Id}}/role', {
    auth: 'admin', needs: ['u2Id'],
    // Ghi promotedUserId TRƯỚC khi gửi để 90 Cleanup luôn hạ quyền, kể cả khi test fail.
    pre: `pm.environment.set('promotedUserId', pm.environment.get('u2Id'));`,
    body: { role: 'ADMIN' },
    test: `st(200);\npm.test('U2 là ADMIN', function () { pm.expect(b.role).to.eql('ADMIN'); });`,
  }),
  req('AD05b U2 vào /admin/users → 200 (role đọc từ DB mỗi request)', 'GET', '/admin/users', {
    auth: 'u2', needs: ['promotedUserId'], test: `st(200);`,
  }),
  req('AD05c [W] Hạ U2 về USER', 'PATCH', '/admin/users/{{u2Id}}/role', {
    auth: 'admin', needs: ['u2Id'], body: { role: 'USER' },
    test: `st(200);\npm.test('U2 là USER', function () { pm.expect(b.role).to.eql('USER'); });\nif (pm.response.code === 200 && b.role === 'USER') E.set('promotedUserId', '');`,
  }),
  req('AD05d U2 vào /admin/users → 403', 'GET', '/admin/users', { auth: 'u2', test: `st(403);` }),
  req('AD06 Admin xem danh sách đánh giá', 'GET', '/admin/reviews', {
    auth: 'admin', test: `st(200);\npm.test('Có phân trang', function () { pm.expect(b.data).to.be.an('array'); pm.expect(b.meta).to.have.property('hasMore'); });`,
  }),
  req('AD07a [W][DEL] Admin xoá đánh giá id 0 (không tồn tại) → 404', 'DELETE', '/admin/reviews/0', {
    auth: 'admin', desc: 'Dùng id 0 (auto-increment không bao giờ cấp) để chắc chắn không xoá dữ liệu thật.',
    test: `st(404);\nmsgHas('Không tìm thấy đánh giá');`,
  }),
  req('AD07b [W] Admin xoá đánh giá id "abc" → 400', 'DELETE', '/admin/reviews/abc', { auth: 'admin', test: `st(400);` }),
  req('AD08a [W][DEL] Admin xoá công thức id "abc" → 404', 'DELETE', '/admin/recipes/abc', {
    auth: 'admin', desc: 'id không phải số nên service trả 404 mà không truy vấn DB.',
    test: `st(404);\nmsgHas('Không tìm thấy công thức');`,
  }),
  // ---- L8: xoá công thức thì favorite/review của người khác rơi về snapshot ----
  req('L8-1 [W] U2 yêu thích công thức phụ', 'POST', '/favorites', {
    auth: 'u2', needs: ['recipeId2', 'recipeId2Title'], creates: { type: 'favorite', owner: 'u2', expected: 201 }, 
    body: { recipeId: '{{recipeId2}}', source: 'LOCAL' },
    test: `st(201);\nif (pm.response.code === 201 && b && b.id) E.set('favorite2Id', String(b.id));`,
  }),
  req('L8-2 [W] U2 đánh giá công thức phụ', 'POST', '/recipes/{{recipeId2}}/reviews', {
    auth: 'u2', needs: ['recipeId2'], query: [['source', 'LOCAL']],
    creates: { type: 'review', owner: 'u2', expected: 200, pick: "E.get('recipeId2')", extra: "{ source: 'LOCAL', reviewId: b && b.review && b.review.id }" }, 
    body: { rating: 4, comment: 'QA {{runId}} L8' },
    test: `st(200);\nif (pm.response.code === 200 && b && b.review) E.set('review2Id', String(b.review.id));`,
  }),
  req('L8-3 [W] U1 đổi tên công thức phụ (xác minh nguồn gốc)', 'PATCH', '/recipes/{{recipeId2}}', {
    needs: ['recipeId2'], body: { title: 'QA {{runId}} Canh trứng (tên mới)' },
    test: `
st(200);
var ok = pm.response.code === 200 && String(b.id) === E.get('recipeId2') &&
  String(b.author.id) === E.get('u1Id') && String(b.title).indexOf(E.get('runId')) !== -1;
pm.test('Công thức thuộc U1 và runId hiện tại', function () { pm.expect(ok).to.eql(true); });
E.set('recipeId2Verified', ok ? E.get('runId') : '');`,
  }),
  req('L8-4 [W][DEL] Admin xoá công thức phụ của lần chạy này', 'DELETE', '/admin/recipes/{{recipeId2}}', {
    auth: 'admin', needs: ['recipeId2'], track: true,
    pre: `
(function () {
  var E = pm.environment, r = E.get('runId');
  if (E.get('recipeId2RunId') !== r || E.get('recipeId2Verified') !== r) {
    console.warn('[SKIP] recipeId2 chưa xác minh thuộc runId hiện tại: không xoá.');
    pm.execution.skipRequest();
  }
})();`,
    test: `st(204);\nif (pm.response.code === 204) { markDone('recipe', E.get('recipeId2')); E.set('recipeId2Deleted', E.get('runId')); }`,
  }),
  // L8-5..L8-7 chỉ có nghĩa khi L8-4 đã xoá công thức phụ thành công (204) trong lần chạy này.
  // L8-4 bị bỏ qua (thiếu Admin, chưa xác minh nguồn gốc) hoặc trả mã khác 204 thì cả ba tự SKIP có lý do.
  req('L8-5 U2: danh sách yêu thích rơi về snapshot (tên cũ)', 'GET', '/favorites', {
    auth: 'u2', needs: ['favorite2Id', 'recipeId2Title'], pre: L8_AFTER_DELETE,
    test: `st(200);\nvar it = (b.data || []).filter(function (x) { return String(x.id) === E.get('favorite2Id'); })[0];\npm.test('Còn mục, title = snapshot lúc lưu', function () { pm.expect(it, 'favorite2').to.be.an('object'); pm.expect(it.title).to.eql(E.get('recipeId2Title')); });`,
  }),
  req('L8-6 U2: đánh giá của tôi rơi về snapshot (tên cũ)', 'GET', '/reviews/mine', {
    auth: 'u2', needs: ['review2Id', 'recipeId2Title'], pre: L8_AFTER_DELETE,
    test: `st(200);\nvar it = (b.data || []).filter(function (x) { return String(x.id) === E.get('review2Id'); })[0];\npm.test('Còn mục, title = snapshot lúc đánh giá', function () { pm.expect(it, 'review2').to.be.an('object'); pm.expect(it.title).to.eql(E.get('recipeId2Title')); });`,
  }),
  req('L8-7 Chi tiết công thức đã xoá → 404', 'GET', '/recipes/{{recipeId2}}', {
    needs: ['recipeId2'], query: [['source', 'LOCAL']], pre: L8_AFTER_DELETE, test: `st(404);`,
  }),
]);

// ------------------------------------------------------------ 10 Security --
const UNAUTH = `st(401);\npm.test('Body 401 của guard', function () { pm.expect(b).to.eql({ message: 'Unauthorized', statusCode: 401 }); });`;
const noTok = (id, m, p, q) => req(`SEC-${id} Không có token: ${m} ${p} → 401`, m, p, { auth: 'none', query: q, test: UNAUTH });
const security = folder('10 Security', 'Guard JWT là toàn cục: mỗi controller một request đại diện.', [
  noTok('01', 'GET', '/auth/profile'),
  noTok('02', 'GET', '/recipes/popular'),
  noTok('03', 'GET', '/favorites'),
  noTok('04', 'GET', '/reviews/mine'),
  noTok('05', 'GET', '/meal-plan', [['from', '2026-12-14'], ['to', '2026-12-20']]),
  noTok('06', 'GET', '/shopping-items'),
  noTok('07', 'GET', '/ingredients/autocomplete', [['q', 'a']]),
  noTok('08', 'GET', '/admin/users'),
  req('SEC-09 [W] Không có token: POST /media/images → 401', 'POST', '/media/images', {
    creates: { type: 'media', owner: 'anon', expected: 401, pick: "b.url" }, auth: 'none', formdata: [{ key: 'note', value: 'x', type: 'text' }], test: UNAUTH,
  }),
  req('SEC-10 Token sai định dạng → 401', 'GET', '/auth/profile', { auth: 'invalid', test: UNAUTH }),
  req('SEC-11 Token bị sửa chữ ký → 401', 'GET', '/auth/profile', { auth: 'tampered', test: UNAUTH }),
  req('SEC-12 Token giả payload (chữ ký cũ) → 401', 'GET', '/auth/profile', { auth: 'forged', test: UNAUTH }),
  req('SEC-13 Sai scheme "Token xxx" → 401', 'GET', '/auth/profile', { auth: 'scheme', test: UNAUTH }),
  req('SEC-14 Route công khai kèm token rác vẫn chạy', 'POST', '/auth/login', {
    auth: 'invalid', slow: true, needs: ['u1Email', 'u1Password'],
    body: { email: '{{u1Email}}', password: '{{u1Password}}' },
    test: `st(200);\npm.test('Vẫn đăng nhập được', function () { pm.expect(b.accessToken).to.be.a('string'); });`,
  }),
  req('SEC-15 USER vào /admin/reviews → 403', 'GET', '/admin/reviews', {
    test: `st(403);\nmsgHas('Bạn không có quyền thực hiện thao tác này');`,
  }),
]);

// ------------------------------------------------------------- 90 Cleanup --
// Cleanup KHÔNG tin vào canary cũ: C00a huỷ canary, C00b xác minh lại (cùng điều
// kiện với Setup). Xác minh thất bại thì nhảy thẳng tới báo cáo, không xoá gì.
const CLEAN_NAMES = {
  prep: 'C00a Chuẩn bị Cleanup, huỷ canary cũ',
  canary: 'C00b Xác minh lại canary',
  report: 'C05 Báo cáo dọn dẹp',
};
const SCAN_TYPES = ['shoppingItem', 'mealPlan', 'review', 'favorite', 'recipe'];

// Pre-request chung của Cleanup: canary không hợp lệ thì không làm gì (kể cả GET).
const CLEAN_GATE = `
var E = pm.environment;
${CANARY_FN.replace(/^\n/, '')}
var __gate = canaryProblem(E);
if (__gate) {
  console.warn('[Cleanup] Bỏ qua "' + pm.info.requestName + '": ' + __gate);
  pm.execution.skipRequest();
}`;

// Đọc một biến JSON; rỗng thì trả def, hỏng thì trả null.
const JSON_FN = `
function readJson(k, def) {
  var v = E.get(k);
  if (v === undefined || v === null || v === '') return def;
  try { return JSON.parse(v); } catch (e) { return null; }
}`;

// Nguồn gốc của một dòng trong danh sách U1/U2: chủ sở hữu đã được xác minh ở
// C00c/C00d (tài khoản do CHÍNH lần chạy này tạo), dòng được tạo sau tài khoản,
// và riêng công thức thì tiêu đề phải chứa runId.
const ORIGIN_FN = `
function originProblem(owner, type, x) {
  var owners = readJson('cleanupVerifiedOwners', {}) || {};
  var o = owners[owner];
  if (!o || o.runId !== E.get('runId')) return 'chủ sở hữu chưa được xác minh';
  var t0 = Date.parse(o.createdAt), t = Date.parse(x && x.createdAt);
  if (!(t0 > 0) || !(t > 0)) return 'không đọc được createdAt';
  if (t < t0) return 'tạo trước tài khoản kiểm thử';
  if (type === 'recipe' && String(x.title || '').indexOf(E.get('runId')) === -1) return 'tiêu đề không chứa runId';
  return '';
}
// Định danh dùng để xoá: review xoá theo (recipeId, source), các loại khác theo id.
function rowRef(type, owner, x) {
  if (type === 'review') return { type: 'review', id: String(x.recipeId), owner: owner, source: x.source || 'LOCAL' };
  return { type: type, id: String(x.id), owner: owner };
}
function addManual(entry) {
  var m = readJson('cleanupManual', []);
  if (!Array.isArray(m)) { pm.test('[Cleanup] cleanupManual hỏng', function () { pm.expect.fail('cleanupManual không phải mảng JSON'); }); return; }
  var k = keyOf(entry);
  if (!m.some(function (y) { return keyOf(y) === k; })) m.push(entry);
  E.set('cleanupManual', JSON.stringify(m));
}`;

// Liệt kê dữ liệu của U1/U2 qua API (có phân trang). mode = discover (trước khi
// xoá) | verify (sau khi xoá). Hàng đợi việc nằm trong scanQueue, kết quả trong scanState.
function scanRequest(name, mode) {
  return req(name, 'GET', '/{{scanPath}}', {
    auth: 'none',
    bearer: 'scanToken',
    track: true,
    desc: mode === 'discover'
      ? 'Lặp qua từng loại dữ liệu của U1/U2 đã xác minh (mỗi lượt một trang, tối đa ' + SCAN_PAGE_CAP + ' trang mỗi loại). Mục đã theo dõi: xác nhận thuộc chủ sở hữu. Mục chưa theo dõi có nguồn gốc rõ: thêm vào created để xoá. Không rõ nguồn gốc: đưa vào cleanupManual, KHÔNG xoá.'
      : 'Liệt kê lại sau khi xoá. Mục đã đánh dấu xong mà vẫn còn: mở lại. Mục đang chờ không còn trong danh sách đầy đủ: coi như đã xoá. Dữ liệu mới phát hiện: thêm vào created hoặc cleanupManual.',
    pre: `
${CLEAN_GATE.replace(/^\n/, '')}
if (!__gate) (function () {
  var MODE = ${JSON.stringify(mode)}, TYPES = ${JSON.stringify(SCAN_TYPES)};
  var TOKEN = { u1: 'accessToken', u2: 'user2Token' };
${JSON_FN.replace(/^\n/, '')}
  var owners = readJson('cleanupVerifiedOwners', {}) || {};
  var q = readJson('scanQueue', null);
  var state = readJson('scanState', {}) || {};
  if (!q || q.mode !== MODE || !Array.isArray(q.jobs)) {
    q = { mode: MODE, jobs: [] };
    state[MODE] = {};
    Object.keys(owners).sort().forEach(function (o) {
      TYPES.forEach(function (t) { q.jobs.push({ owner: o, type: t, cursor: '', page: 0 }); state[MODE][o + ':' + t] = { status: 'pending', rows: 0, seen: [] }; });
    });
    E.set('scanState', JSON.stringify(state));
  }
  while (q.jobs.length && !E.get(TOKEN[q.jobs[0].owner])) {
    var bad = q.jobs.shift();
    state[MODE][bad.owner + ':' + bad.type] = { status: 'failed', rows: 0, seen: [], note: 'thiếu token' };
    E.set('scanState', JSON.stringify(state));
  }
  E.set('scanQueue', JSON.stringify(q));
  if (!q.jobs.length) { console.log('[Cleanup] ' + MODE + ': không còn danh sách cần liệt kê.'); pm.execution.skipRequest(); return; }
  var j = q.jobs[0];
  var cur = j.cursor ? '&cursor=' + encodeURIComponent(j.cursor) : '';
  function ymd(d) { return d.toISOString().slice(0, 10); }
  var from = /^\\d{4}-\\d{2}-\\d{2}$/.test(E.get('planFrom') || '') ? E.get('planFrom') : ymd(new Date());
  var to = ymd(new Date(Date.parse(from + 'T00:00:00Z') + 30 * 86400000));
  var p = { recipe: 'recipes/mine?limit=50' + cur, favorite: 'favorites?limit=50' + cur, review: 'reviews/mine?limit=50' + cur,
    shoppingItem: 'shopping-items', mealPlan: 'meal-plan?from=' + from + '&to=' + to }[j.type];
  E.set('scanPath', p);
  E.set('scanToken', E.get(TOKEN[j.owner]));
})();`,
    test: `
var MODE = ${JSON.stringify(mode)};
${JSON_FN.replace(/^\n/, '')}
${ORIGIN_FN.replace(/^\n/, '')}
var q = readJson('scanQueue', null);
var state = readJson('scanState', {}) || {};
if (!q || !Array.isArray(q.jobs) || !q.jobs.length) {
  pm.test('[Cleanup] Hàng đợi liệt kê hợp lệ', function () { pm.expect.fail('scanQueue rỗng hoặc hỏng'); });
  return;
}
var j = q.jobs.shift();
var key = j.owner + ':' + j.type;
state[MODE] = state[MODE] || {};
var s = state[MODE][key] || { status: 'pending', rows: 0, seen: [] };
var code = pm.response.code;
var rows = code === 200 ? (Array.isArray(b) ? b : (b && Array.isArray(b.data) ? b.data : null)) : null;
pm.test('Liệt kê ' + key + ' trang ' + (j.page + 1) + ': 200 và đúng dạng', function () { pm.expect(code).to.eql(200); pm.expect(rows).to.be.an('array'); });
if (!rows) {
  s.status = 'failed'; s.http = code;
} else {
  var list = loadCreated();
  if (!list) {
    s.status = 'failed'; s.note = 'created hỏng';
    pm.test('[Cleanup] created đọc được', function () { pm.expect.fail('created không phải mảng JSON'); });
  } else {
    var r = E.get('runId');
    rows.forEach(function (x) {
      var ref = rowRef(j.type, j.owner, x);
      var k = keyOf(ref);
      s.rows += 1;
      s.seen.push(k);
      var have = null;
      list.forEach(function (y) { if (y.runId === r && keyOf(y) === k) have = y; });
      var why = originProblem(j.owner, j.type, x);
      if (have) {
        // Mục do lần chạy này tạo (đã theo dõi) và đang nằm trong danh sách của chính chủ sở hữu.
        if (j.type === 'recipe') have.verified = true;
        // Đã đánh dấu xong mà vẫn còn trên server: mở lại để xoá.
        if (have.done) { have.done = false; delete have.failed; have.attempts = 0; have.reopenedBy = MODE; if (MODE === 'verify') have.verifyFailed = true; }
      } else if (!why) {
        var extra = { origin: MODE === 'discover' ? 'discovery' : 'verify', createdAt: x.createdAt };
        if (ref.source) extra.source = ref.source;
        if (j.type === 'recipe') { extra.verified = true; extra.title = x.title; }
        list.push((function () { var it = { type: ref.type, id: ref.id, owner: j.owner, runId: r, done: false }; Object.keys(extra).forEach(function (kk) { it[kk] = extra[kk]; }); return it; })());
      } else {
        addManual({ type: ref.type, id: ref.id, owner: j.owner, source: ref.source, runId: r, reason: why, title: x.title, createdAt: x.createdAt, foundBy: MODE });
      }
    });
    E.set('created', JSON.stringify(list));
    var more = !Array.isArray(b) && b.meta && b.meta.hasMore === true && b.meta.nextCursor;
    if (more) {
      if (j.page + 1 >= ${SCAN_PAGE_CAP}) { s.status = 'failed'; s.note = 'vượt quá ${SCAN_PAGE_CAP} trang'; }
      else { s.status = 'pending'; q.jobs.unshift({ owner: j.owner, type: j.type, cursor: String(b.meta.nextCursor), page: j.page + 1 }); }
    } else {
      s.status = 'complete';
      if (MODE === 'verify') {
        // Danh sách đầy đủ: mục đang chờ mà không còn trong danh sách thì đã bị xoá.
        var seen = {};
        s.seen.forEach(function (k) { seen[k] = true; });
        list.forEach(function (y) {
          if (y.runId !== r || y.done || y.owner !== j.owner || y.type !== j.type) return;
          if (y.unknown ? s.rows === 0 : !seen[keyOf(y)]) { y.done = true; y.doneBy = 'verify:absent'; }
        });
        E.set('created', JSON.stringify(list));
      }
    }
  }
}
state[MODE][key] = s;
E.set('scanState', JSON.stringify(state));
E.set('scanQueue', JSON.stringify(q));
if (q.jobs.length) pm.execution.setNextRequest(pm.info.requestName);`,
  });
}

function reloginOwner(name, owner) {
  const tokenVar = owner === 'u1' ? 'accessToken' : 'user2Token';
  return req(name, 'POST', '/auth/login', {
    auth: 'none',
    slow: true,
    track: true,
    needs: [`${owner}Email`, `${owner}Password`, `${owner}Id`, 'runId'],
    desc: `Chỉ coi ${owner.toUpperCase()} là tài khoản kiểm thử của lần chạy này khi: id khớp ${owner}Id, email đúng dạng qa-${owner}+<runId>@example.test và created có mục user tương ứng do lần chạy này tạo.`,
    pre: CLEAN_GATE,
    body: { email: `{{${owner}Email}}`, password: `{{${owner}Password}}` },
    test: `
st(200);
${JSON_FN.replace(/^\n/, '')}
var r = E.get('runId');
var email = String(E.get('${owner}Email') || '').trim().toLowerCase();
var list = loadCreated() || [];
var userItem = null;
list.forEach(function (x) { if (x.type === 'user' && x.owner === '${owner}' && x.runId === r && x.id === String(E.get('${owner}Id'))) userItem = x; });
var ok = pm.response.code === 200 && !!b && !!b.user && typeof b.accessToken === 'string' &&
  String(b.user.id) === String(E.get('${owner}Id')) &&
  String(b.user.email).toLowerCase() === email &&
  email === 'qa-${owner}+' + r + '@example.test' && !!userItem && !!userItem.createdAt;
pm.test('${owner.toUpperCase()} là tài khoản kiểm thử do lần chạy này tạo', function () { pm.expect(ok).to.eql(true); });
if (ok) {
  E.set('${tokenVar}', b.accessToken);
  var owners = readJson('cleanupVerifiedOwners', {}) || {};
  owners['${owner}'] = { runId: r, createdAt: userItem.createdAt };
  E.set('cleanupVerifiedOwners', JSON.stringify(owners));
} else {
  console.warn('[Cleanup] Không xác minh được ${owner.toUpperCase()}: dữ liệu của tài khoản này sẽ KHÔNG bị xoá.');
}`,
  });
}

const CLEAN_TODO = `
function cleanTodo(list) {
  var ORDER = ${JSON.stringify(CLEAN_ORDER)};
  var owners = readJson('cleanupVerifiedOwners', {}) || {};
  var max = Number(E.get('cleanupMaxAttempts')) || 3;
  var r = E.get('runId');
  return list.map(function (x, i) { return { x: x, i: i }; }).filter(function (o) {
    var x = o.x;
    return x.runId === r && !x.done && !x.unknown && !x.failed && ORDER[x.type] &&
      owners[x.owner] && owners[x.owner].runId === r && /^\\d+$/.test(String(x.id)) &&
      (x.attempts || 0) < max && (x.type !== 'recipe' || x.verified === true);
  }).sort(function (a, b) { return ORDER[a.x.type] - ORDER[b.x.type] || a.i - b.i; }).map(function (o) { return o.x; });
}`;

const cleanup = folder('90 Cleanup', 'Chạy với CÙNG environment đã dùng cho lần chạy. Xác minh lại canary → đăng nhập lại U1/U2 và xác minh đúng là tài khoản do lần chạy này tạo → hạ quyền → liệt kê dữ liệu của U1/U2 → xoá (con trước, công thức sau cùng; chỉ 204/404 mới tính là xong, tối đa cleanupMaxAttempts lần) → liệt kê lại → báo cáo. Không xoá dữ liệu chưa rõ nguồn gốc. U1/U2 và ảnh Cloudinary KHÔNG xoá được qua API.', [
  req(CLEAN_NAMES.prep, 'GET', '/', {
    auth: 'none',
    pre: `
(function () {
  var E = pm.environment;
  ['canaryRunId', 'canaryBaseUrl', 'canaryEnvName', 'canaryVerifiedAt', 'cleanupPath', 'cleanupToken', 'cleanupSource',
    'scanPath', 'scanToken', 'scanQueue'].forEach(function (k) { E.set(k, ''); });
  E.set('cleanupLoopCount', '0');
  E.set('cleanupVerifiedOwners', '{}');
  E.set('scanState', '{}');
  // Lần Cleanup mới: cho các mục chưa xong được thử lại từ đầu.
  var v = E.get('created'), list = null;
  try { list = v ? JSON.parse(v) : []; } catch (e) { list = null; }
  if (Array.isArray(list)) {
    list.forEach(function (x) { if (x && !x.done) { delete x.failed; x.attempts = 0; } });
    E.set('created', JSON.stringify(list));
  } else {
    console.error('[Cleanup] Biến created hỏng: không sửa, cần kiểm tra tay.');
  }
})();`,
    test: `st(200);`,
  }),

  req(CLEAN_NAMES.canary, 'POST', '/auth/login', {
    auth: 'none',
    slow: true,
    needs: ['canaryEmail', 'canaryPassword', 'expectedDbMarker', 'runId'],
    pre: `
if (pm.environment.get('envProfile') !== 'local-test') {
  console.warn('[Cleanup] envProfile khác local-test: không xác minh canary, không xoá gì.');
  pm.execution.skipRequest();
}`,
    body: { email: '{{canaryEmail}}', password: '{{canaryPassword}}' },
    desc: 'Cùng điều kiện với S03. Thất bại thì nhảy tới báo cáo, không xoá gì.',
    test: `${CANARY_VERIFY.replace(/^\n/, '')}
if (!canaryOk) {
  console.error('[Cleanup] Canary không hợp lệ: dừng Cleanup, không xoá dữ liệu nào.');
  pm.execution.setNextRequest(${JSON.stringify(CLEAN_NAMES.report)});
}`,
  }),

  reloginOwner('C00c Đăng nhập lại U1 và xác minh chủ sở hữu', 'u1'),
  reloginOwner('C00d Đăng nhập lại U2 và xác minh chủ sở hữu', 'u2'),

  req('C00e Đăng nhập Admin (chỉ khi còn quyền tạm nâng)', 'POST', '/auth/login', {
    auth: 'none',
    slow: true,
    needs: ['adminEmail', 'adminPassword', 'promotedUserId'],
    pre: CLEAN_GATE,
    body: { email: '{{adminEmail}}', password: '{{adminPassword}}' },
    test: `
st(200);
var isAdmin = !!(b && b.user && b.user.role === 'ADMIN' && typeof b.accessToken === 'string');
pm.test('Tài khoản có role ADMIN', function () { pm.expect(isAdmin).to.eql(true); });
if (isAdmin) E.set('adminToken', b.accessToken);`,
  }),

  req('C01 [W] Hạ quyền người dùng được nâng tạm', 'PATCH', '/admin/users/{{promotedUserId}}/role', {
    auth: 'admin', needs: ['promotedUserId', 'runId'],
    pre: `
${CLEAN_GATE.replace(/^\n/, '')}
if (!__gate) (function () {
  var id = E.get('promotedUserId'), r = E.get('runId'), list = [];
  try { list = JSON.parse(E.get('created') || '[]'); } catch (e) { list = []; }
  var ours = (id === E.get('u1Id') || id === E.get('u2Id')) &&
    list.some(function (x) { return x && x.type === 'user' && x.runId === r && x.id === String(id); });
  if (!ours) {
    console.warn('[Cleanup] promotedUserId không phải U1/U2 do lần chạy này tạo: không đụng tới, cần xử lý tay.');
    pm.execution.skipRequest();
  }
})();`,
    body: { role: 'USER' },
    test: `st(200);\npm.test('Đã về USER', function () { pm.expect(b && b.role).to.eql('USER'); });\nif (pm.response.code === 200 && b && b.role === 'USER') E.set('promotedUserId', '');`,
  }),

  scanRequest('C02 Liệt kê dữ liệu của U1/U2 (lặp)', 'discover'),

  req('C03 [W][DEL] Xoá mục tiếp theo (lặp)', 'DELETE', '/{{cleanupPath}}', {
    auth: 'none',
    bearer: 'cleanupToken',
    track: true,
    query: [['source', '{{cleanupSource}}']],
    pre: `
${CLEAN_GATE.replace(/^\n/, '')}
if (!__gate) (function () {
${KEY_FN.replace(/^\n/, '')}
${JSON_FN.replace(/^\n/, '')}
${CLEAN_TODO.replace(/^\n/, '')}
  var TOKEN = { u1: 'accessToken', u2: 'user2Token' };
  var list = loadCreated();
  if (!list) { console.error('[Cleanup] created hỏng: không xoá gì.'); pm.execution.skipRequest(); return; }
  var loops = Number(E.get('cleanupLoopCount')) || 0;
  if (loops >= ${CLEANUP_LOOP_CAP}) { console.error('[Cleanup] Đã đạt giới hạn ${CLEANUP_LOOP_CAP} lượt xoá.'); pm.execution.skipRequest(); return; }
  var todo = cleanTodo(list);
  if (!todo.length) { console.log('[Cleanup] Không còn mục nào xoá được tự động.'); pm.execution.skipRequest(); return; }
  var it = todo[0];
  var p = { shoppingItem: 'shopping-items/' + it.id, mealPlan: 'meal-plan/' + it.id,
    review: 'recipes/' + it.id + '/reviews', favorite: 'favorites/' + it.id, recipe: 'recipes/' + it.id }[it.type];
  E.set('cleanupPath', p);
  E.set('cleanupSource', it.source || 'LOCAL');
  E.set('cleanupToken', E.get(TOKEN[it.owner]) || '');
  E.set('cleanupLoopCount', String(loops + 1));
  pm.variables.set('__cleanupItem', JSON.stringify({ type: it.type, id: it.id, owner: it.owner, source: it.source }));
  if (!E.get('cleanupToken')) { console.warn('[Cleanup] Thiếu token của ' + it.owner + '.'); pm.execution.skipRequest(); }
})();`,
    test: `
${JSON_FN.replace(/^\n/, '')}
${CLEAN_TODO.replace(/^\n/, '')}
var cur = {};
try { cur = JSON.parse(pm.variables.get('__cleanupItem') || '{}'); } catch (e) { cur = {}; }
var code = pm.response.code, ok = code === 204 || code === 404;
var max = Number(E.get('cleanupMaxAttempts')) || 3;
pm.test('Xoá ' + cur.type + ' ' + cur.id + ' (' + cur.owner + '): 204 hoặc 404', function () { pm.expect([204, 404]).to.include(code); });
var list = loadCreated();
if (!list) {
  pm.test('[Cleanup] created đọc được', function () { pm.expect.fail('created không phải mảng JSON'); });
  return;
}
var k = keyOf(cur), hit = 0;
list.forEach(function (x) {
  if (x.runId !== E.get('runId') || keyOf(x) !== k) return;
  hit++;
  x.lastStatus = code;
  if (ok) { x.done = true; x.doneBy = 'cleanup'; delete x.failed; }
  else {
    x.attempts = (x.attempts || 0) + 1;
    if (x.attempts >= max) { x.failed = true; console.warn('[Cleanup] ' + k + ' thất bại ' + x.attempts + ' lần (HTTP ' + code + '): giữ lại để xử lý.'); }
  }
});
pm.test('[Cleanup] Mục vừa xoá có trong created', function () { pm.expect(hit).to.be.above(0); });
E.set('created', JSON.stringify(list));
if (hit && cleanTodo(list).length && (Number(E.get('cleanupLoopCount')) || 0) < ${CLEANUP_LOOP_CAP}) pm.execution.setNextRequest(pm.info.requestName);`,
  }),

  scanRequest('C04 Liệt kê lại để xác nhận đã xoá (lặp)', 'verify'),

  req(CLEAN_NAMES.report, 'GET', '/', {
    auth: 'none',
    track: true,
    desc: 'Chỉ khi mọi mục đã dọn xong, không còn mục cần xử lý tay và không còn quyền tạm nâng thì mới xoá token, canary và biến tạm. Ngược lại GIỮ NGUYÊN mọi dấu vết (created, mật khẩu U1/U2, cleanupManual...) để chạy lại 90 Cleanup hoặc xử lý tay.',
    test: `
st(200);
${JSON_FN.replace(/^\n/, '')}
${CANARY_FN.replace(/^\n/, '')}
var list = loadCreated();
var pend = list ? list.filter(function (x) { return x && !x.done && x.type !== 'user' && x.type !== 'media'; }) : null;
var manual = readJson('cleanupManual', []);
var orphans = readJson('createdOrphans', []);
var keep = (list || []).filter(function (x) { return x && (x.type === 'user' || x.type === 'media'); });
var canary = canaryProblem(E);
if (canary) console.warn('[Cleanup] Canary: ' + canary + '. Không có thao tác xoá nào được thực hiện trong lần này.');
console.log('[Cleanup] Còn chờ dọn: ' + JSON.stringify(pend));
console.log('[Cleanup] Cần xử lý tay (cleanupManual): ' + JSON.stringify(manual));
console.log('[Cleanup] Không xoá được qua API (user/media): ' + JSON.stringify(keep.map(function (x) { return { type: x.type, id: x.id, owner: x.owner }; })));
pm.test('created đọc được và không còn mục chưa dọn (trừ user/media)', function () { pm.expect(pend, JSON.stringify(pend)).to.eql([]); });
pm.test('Không còn mục cần xử lý tay (cleanupManual, createdOrphans)', function () {
  pm.expect(manual, 'cleanupManual').to.eql([]);
  pm.expect(orphans, 'createdOrphans').to.eql([]);
});
pm.test('Không còn quyền tạm nâng', function () { pm.expect(E.get('promotedUserId') || '').to.eql(''); });
var allDone = !!pend && pend.length === 0 && Array.isArray(manual) && manual.length === 0 &&
  Array.isArray(orphans) && orphans.length === 0 && !E.get('promotedUserId');
['cleanupToken', 'scanToken', 'cleanupPath', 'scanPath'].forEach(function (k) { E.set(k, ''); });
if (allDone) {
  ['accessToken', 'user2Token', 'adminToken', 'tamperedToken', 'forgedPayloadToken', 'resetToken',
    'canaryRunId', 'canaryBaseUrl', 'canaryEnvName', 'canaryVerifiedAt',
    'cleanupSource', 'cleanupLoopCount', 'cleanupVerifiedOwners', 'scanQueue', 'scanState']
    .forEach(function (k) { E.set(k, ''); });
  console.log('[Cleanup] Hoàn tất: đã xoá token và canary.');
} else {
  console.warn('[Cleanup] CHƯA xong: giữ nguyên created, token và mật khẩu U1/U2. Chạy lại 90 Cleanup với cùng environment, hoặc xử lý tay các mục trên rồi xoá khỏi biến tương ứng.');
}`,
  }),
]);

// ------------------------------------------------------- 99 Manual-External --
const MANUAL = 'THỦ CÔNG. Kết quả phụ thuộc dịch vụ ngoài hoặc cần thao tác tay: không đưa vào lần chạy tự động.';
const manual = folder('99 Manual-External', 'Mặc định bị chặn (allowExternal=false, allowMail=false). Chỉ chạy từng request bằng tay, sau 00 Setup, khi đã hiểu tác dụng phụ.', [
  req('X01 [EXT] Tìm theo tên món (có thể gọi Spoonacular)', 'GET', '/recipes/search', {
    ext: true, needs: ['runId'], query: [['name', 'QA {{runId}}']],
    desc: MANUAL + ' Gọi Spoonacular khi kết quả LOCAL < 5 và chưa có cursor (tốn quota). Lỗi Spoonacular bị bỏ qua nên vẫn 200.',
    test: `st(200);\npm.test('Đúng cấu trúc meta', function () { ['count', 'localCount', 'spoonacularCount', 'hasMore', 'nextCursor'].forEach(function (k) { pm.expect(b.meta).to.have.property(k); }); });`,
  }),
  req('X02 [EXT] Tìm theo nguyên liệu (có thể gọi Spoonacular)', 'GET', '/recipes/search', {
    ext: true, query: [['ingredients', 'trứng,cà chua']], desc: MANUAL, test: `st(200);`,
  }),
  req('X03 [EXT] Chi tiết công thức SPOONACULAR', 'GET', '/recipes/{{spoonacularRecipeId}}', {
    ext: true, query: [['source', 'SPOONACULAR']],
    desc: MANUAL + ' Luôn gọi Spoonacular. 200, 404 hoặc 503 tuỳ dịch vụ ngoài: kiểm tra bằng mắt.',
    test: `console.log('X03 status ' + pm.response.code + ' (kiểm tra thủ công)');`,
  }),
  req('X04 [EXT][W] Thêm mua sắm từ công thức SPOONACULAR', 'POST', '/shopping-items/from-recipe/{{spoonacularRecipeId}}', {
    ext: true, query: [['source', 'SPOONACULAR']],
    creates: { type: 'shoppingItem', owner: 'u1', expected: 201, pick: "b.map(function (x) { return x.id; })" }, 
    desc: MANUAL + ' Gọi Spoonacular getById. Các mục tạo ra được ghi vào created để 90 Cleanup xoá.',
    test: `console.log('X04 status ' + pm.response.code + ' (kiểm tra thủ công)');`,
  }),
  req('X05 [EXT][W] Tạo công thức có nameEn (Spoonacular parseIngredients)', 'POST', '/recipes', {
    ext: true, slow: true,
    creates: { type: 'recipe', owner: 'u1', expected: 201, extra: "{ title: b.title }" }, 
    body: {
      title: 'QA {{runId}} Ức gà luộc', servings: 2, steps: ['Luộc chín.'],
      ingredients: [{ nameVi: 'Ức gà', nameEn: 'chicken breast', quantity: 200, unit: 'g' }],
    },
    desc: MANUAL + ' parseIngredients chỉ được gọi khi nameEn không khớp CHÍNH XÁC danh mục. Xem nutritionCoverage bằng mắt. Công thức được ghi vào created để 90 Cleanup xoá.',
    test: `console.log('X05 status ' + pm.response.code + ', nutritionCoverage = ' + (b && b.nutritionCoverage));`,
  }),
  req('X06 [EXT][W] Upload ảnh thật lên Cloudinary', 'POST', '/media/images', {
    ext: true, creates: { type: 'media', owner: 'u1', expected: 201, pick: "b.url" }, 
    formdata: [{ key: 'file', type: 'file', src: '' }],
    desc: MANUAL + ' Chọn một ảnh JPEG/PNG/WebP < 5MB trong Postman Desktop. Ảnh đã lên Cloudinary KHÔNG xoá được qua API.',
    test: `console.log('X06 status ' + pm.response.code + ' ' + pm.response.text());`,
  }),
  // ---- L2: quên mật khẩu đầy đủ trên U1 (email .test) ----
  req('X07 [MAIL][W] L2-1 Xin OTP cho U1', 'POST', '/auth/forgot-password', {
    auth: 'none', needs: ['u1Email'],
    body: { email: '{{u1Email}}' },
    desc: MANUAL + ' Tạo bản ghi OTP và gọi Brevo nếu backend có cấu hình (email .test không nhận được thư). Chỉ dùng khi backend KHÔNG cấu hình Brevo: OTP được in ra log server, chép vào biến otpFromLog.',
    test: `st(200);`,
  }),
  req('X08 [MAIL][W] L2-2 OTP sai → 400 OTP_WRONG', 'POST', '/auth/verify-reset-otp', {
    auth: 'none', needs: ['u1Email'],
    body: { email: '{{u1Email}}', otp: '000000' },
    desc: MANUAL + ' Tăng attempts của OTP. Nếu OTP thật đúng là 000000 thì case này không áp dụng.',
    test: `st(400);\npm.test('code OTP_WRONG', function () { pm.expect(b.code).to.eql('OTP_WRONG'); pm.expect(b.message).to.include('Mã xác nhận không đúng'); });`,
  }),
  req('X09 [MAIL][W] L2-3 OTP đúng → resetToken', 'POST', '/auth/verify-reset-otp', {
    auth: 'none', needs: ['u1Email', 'otpFromLog'],
    body: { email: '{{u1Email}}', otp: '{{otpFromLog}}' },
    desc: MANUAL,
    test: `st(200);\npm.test('Có resetToken', function () { pm.expect(b.resetToken).to.be.a('string'); });\nif (pm.response.code === 200) E.set('resetToken', b.resetToken);`,
  }),
  req('X10 [MAIL][W] L2-4 Đặt mật khẩu mới', 'POST', '/auth/reset-password', {
    auth: 'none', needs: ['resetToken'],
    pre: `pm.environment.set('newU1Password', 'Qn' + Math.random().toString(36).slice(2, 10) + '7');`,
    body: { resetToken: '{{resetToken}}', newPassword: '{{newU1Password}}' },
    desc: MANUAL,
    test: `st(200);\npm.test('Thông báo thành công', function () { pm.expect(b.message).to.eql('Đặt lại mật khẩu thành công'); });\nif (pm.response.code === 200) { E.set('u1Password', E.get('newU1Password')); E.set('resetToken', ''); }`,
  }),
  req('X11 [MAIL] L2-5 Token cũ của U1 bị từ chối → 401', 'GET', '/auth/profile', {
    desc: MANUAL + ' resetVersion tăng nên mọi token cấp trước đó mất hiệu lực.',
    test: UNAUTH,
  }),
  req('X12 [MAIL] L2-6 Đăng nhập bằng mật khẩu mới', 'POST', '/auth/login', {
    auth: 'none', slow: true, needs: ['u1Email', 'u1Password'],
    body: { email: '{{u1Email}}', password: '{{u1Password}}' },
    desc: MANUAL,
    test: `st(200);\nif (pm.response.code === 200) E.set('accessToken', b.accessToken);`,
  }),
]);

const collection = {
  info: {
    name: 'Recipe App API',
    description: 'Bộ kiểm thử API Recipe App. Xem backend/postman/README.md trước khi chạy. Mặc định mọi request ghi dữ liệu đều bị chặn. File này được sinh bởi backend/postman/tools/generate.cjs: sửa script rồi sinh lại, không sửa tay.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{accessToken}}', type: 'string' }] },
  event: [ev('prerequest', GUARD), ev('test', COMMON_TEST)],
  item: [setup, health, auth, recipes, favorites, reviews, mealPlans, shopping, ingredientsMedia, admin, security, cleanup, manual],
};

// ------------------------------------------------------------ environments --
const v = (key, value = '', type = 'default') => ({ key, value, type, enabled: true });
const SECRET = 'secret';

const RUNTIME = [
  v('runId'), v('planFrom'), v('planTo'), v('planFar'), v('planBefore'),
  v('accessToken', '', SECRET), v('user2Token', '', SECRET), v('adminToken', '', SECRET),
  v('invalidToken', 'not.a.jwt'), v('tamperedToken', '', SECRET), v('forgedPayloadToken', '', SECRET),
  v('u1Id'), v('u2Id'), v('adminId'),
  v('recipeId'), v('recipeTitle'), v('recipeId2'), v('recipeId2Title'), v('recipeId2RunId'), v('recipeId2Verified'), v('recipeId2Deleted'),
  v('favoriteId'), v('favorite2Id'), v('reviewId'), v('review2Id'), v('reviewSummaryCount'),
  v('mealPlanId'), v('shoppingItemId'),
  v('created', '[]'), v('createdOrphans', '[]'), v('promotedUserId'),
  v('cleanupManual', '[]'), v('cleanupMaxAttempts', '3'), v('cleanupLoopCount'), v('cleanupVerifiedOwners'),
  v('cleanupPath'), v('cleanupSource'), v('cleanupToken', '', SECRET),
  v('scanPath'), v('scanQueue'), v('scanState'), v('scanToken', '', SECRET),
  v('notFoundId', '0'), v('spoonacularRecipeId', '715538'),
  v('maxResponseTime', '1500'), v('maxResponseTimeSlow', '3000'), v('maxResponseTimeExternal', '8000'),
];

const localTest = {
  name: 'Recipe App - Local-Test',
  values: [
    v('baseUrl', 'http://localhost:3000'),
    v('envProfile', 'local-test'), v('readOnlyLock', 'false'),
    v('allowWrite', 'false'), v('allowExternal', 'false'), v('allowMail', 'false'),
    v('canaryEmail'), v('canaryPassword', '', SECRET), v('expectedDbMarker'),
    v('canaryAllowedHosts', 'localhost,127.0.0.1,::1'),
    v('canaryRunId'), v('canaryBaseUrl'), v('canaryEnvName'), v('canaryVerifiedAt'),
    v('u1Email'), v('u1Password', '', SECRET), v('u2Email'), v('u2Password', '', SECRET),
    v('adminEmail'), v('adminPassword', '', SECRET),
    v('deletedUserEmail'), v('deletedUserPassword', '', SECRET),
    v('otpFromLog', '', SECRET), v('resetToken', '', SECRET), v('newU1Password', '', SECRET),
    ...RUNTIME,
  ],
  _postman_variable_scope: 'environment',
};

const sharedReadOnly = {
  name: 'Recipe App - Shared-ReadOnly',
  values: [
    v('baseUrl'),
    v('envProfile', 'shared-readonly'), v('readOnlyLock', 'true'),
    v('allowWrite', 'false'), v('allowExternal', 'false'), v('allowMail', 'false'),
    // Tài khoản CÓ SẴN trên môi trường chung (người dùng tự điền Current value).
    v('u1Email'), v('u1Password', '', SECRET), v('u2Email'), v('u2Password', '', SECRET),
    v('adminEmail'), v('adminPassword', '', SECRET),
    v('deletedUserEmail'), v('deletedUserPassword', '', SECRET),
    ...RUNTIME,
  ],
  _postman_variable_scope: 'environment',
};

// ------------------------------------------------------------------ output --
const json = (obj) => JSON.stringify(obj, null, 2).replace(/\n/g, '\r\n') + '\r\n';
const OUTPUTS = {
  'Recipe-App.postman_collection.json': json(collection),
  'Local-Test.postman_environment.json': json(localTest),
  'Shared-ReadOnly.postman_environment.json': json(sharedReadOnly),
  'fixtures/not-an-image.txt': 'File văn bản dùng cho case ME02: upload sai định dạng phải bị từ chối.\r\n',
};

if (CHECK) {
  const diff = Object.keys(OUTPUTS).filter((f) => {
    const p = path.join(OUT, f);
    return !fs.existsSync(p) || fs.readFileSync(p, 'utf8') !== OUTPUTS[f];
  });
  if (diff.length) {
    console.error('Khác với kết quả sinh (cần chạy lại generate.cjs): ' + diff.join(', '));
    process.exit(1);
  }
  console.log('OK: ' + Object.keys(OUTPUTS).length + ' file khớp với kết quả sinh.');
} else {
  for (const [f, content] of Object.entries(OUTPUTS)) {
    fs.mkdirSync(path.dirname(path.join(OUT, f)), { recursive: true });
    fs.writeFileSync(path.join(OUT, f), content);
  }
  console.log('OK: đã ghi ' + Object.keys(OUTPUTS).length + ' file vào ' + OUT);
}
