// Nhóm 6: Integration Test cho tài liệu Swagger (OpenAPI).
// AppModule thật + database recipe_it, plugin @nestjs/swagger chạy qua ts-jest
// (helpers/swagger-plugin.transformer.cjs) nên tài liệu giống bản `nest build`.
//
// Đối chiếu tài liệu với API thực tế theo ba cách:
//   1. Tĩnh: so với metadata của controller/DTO mà NestJS dùng khi chạy
//      (route, method, @Public, @Roles, @HttpCode, @Param, @Query, @Body,
//      ParseIntPipe, class-validator).
//   2. Gọi HTTP: route nào cũng tồn tại; không token → 401 đúng ở route cần JWT;
//      USER gọi route ADMIN → 403; body lỗi khớp schema đã khai báo.
//   3. Response thật của cả 38 thao tác (luồng thành công) phải khớp mã 2xx và
//      schema đã khai báo trong tài liệu.
//
// Thiếu sót tài liệu đã biết (chưa sửa, chờ duyệt) được ghi trong KNOWN_DOC_GAPS
// và KNOWN_RESPONSE_GAPS. Test so khớp CHÍNH XÁC với danh sách này: thiếu sót mới
// làm test FAIL; sửa xong một mục cũng làm test FAIL để nhớ xoá mục đó khỏi danh sách.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { ModulesContainer } from '@nestjs/core';
import type { OpenAPIObject } from '@nestjs/swagger';
import { getMetadataStorage } from 'class-validator';
import request from 'supertest';
import type { Response } from 'supertest';
import { IS_PUBLIC_KEY } from '../../src/common/decorators/public.decorator';
import { ROLES_KEY } from '../../src/common/decorators/roles.decorator';
import { TOO_LARGE_MESSAGE } from '../../src/media/media.controller';
import { setupSwagger, SWAGGER_PATH } from '../../src/swagger';
import { BACKEND_DIR } from './env';
import { createTestApp, TestApp } from './helpers/app';
import { createAuthedUser } from './helpers/auth';
import { resetDatabase } from './helpers/db';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const transformer = require('./helpers/swagger-plugin.transformer.cjs') as {
  OPTIONS: Record<string, unknown>;
};

// Hằng số metadata nội bộ của @nestjs/common (constants.ts, RouteParamtypes).
const PATH_METADATA = 'path';
const METHOD_METADATA = 'method';
const HTTP_CODE_METADATA = '__httpCode__';
const ROUTE_ARGS_METADATA = '__routeArguments__';
const REQUEST_METHODS = ['get', 'post', 'put', 'delete', 'patch'];
const PARAMTYPE = { BODY: '3', QUERY: '4', PARAM: '5', FILE: '8' };

type Schema = Record<string, unknown>;
type Operation = {
  operationId?: string;
  summary?: string;
  tags?: string[];
  security?: Record<string, unknown>[];
  parameters?: { name: string; in: string; required?: boolean }[];
  requestBody?: {
    required?: boolean;
    content: Record<string, { schema: Schema }>;
  };
  responses: Record<
    string,
    { content?: Record<string, { schema?: Schema }>; examples?: unknown }
  >;
};

type ActualRoute = {
  key: string; // "GET /recipes/{id}"
  method: string;
  path: string; // dạng OpenAPI
  isPublic: boolean;
  roles: string[];
  successCode: number;
  pathParams: string[];
  parseIntParams: string[];
  queryDto?: new () => unknown;
  bodyDto?: new () => unknown;
  hasFile: boolean;
};

// ---------- Metadata thực tế của NestJS ----------

function joinPath(...parts: (string | undefined)[]): string {
  const joined = parts
    .flatMap((p) => (p ?? '').split('/'))
    .filter(Boolean)
    .join('/');
  return `/${joined}`;
}

function collectRoutes(container: ModulesContainer): ActualRoute[] {
  const routes: ActualRoute[] = [];
  const seen = new Set<unknown>();
  for (const moduleRef of container.values()) {
    for (const wrapper of moduleRef.controllers.values()) {
      const ctor = wrapper.metatype as
        (new (...a: unknown[]) => unknown) | null;
      if (!ctor || seen.has(ctor)) continue;
      seen.add(ctor);
      const proto = ctor.prototype as Record<string, unknown>;
      const ctrlPath = Reflect.getMetadata(PATH_METADATA, ctor) as string;
      for (const name of Object.getOwnPropertyNames(proto)) {
        const handler = proto[name];
        if (name === 'constructor' || typeof handler !== 'function') continue;
        const methodPath = Reflect.getMetadata(PATH_METADATA, handler) as
          string | undefined;
        if (methodPath === undefined) continue;
        const method =
          REQUEST_METHODS[
            Reflect.getMetadata(METHOD_METADATA, handler) as number
          ];
        const path = joinPath(ctrlPath, methodPath).replace(/:(\w+)/g, '{$1}');
        const meta = <T>(key: string) =>
          (Reflect.getMetadata(key, handler) ??
            Reflect.getMetadata(key, ctor)) as T | undefined;

        const args = (Reflect.getMetadata(ROUTE_ARGS_METADATA, ctor, name) ??
          {}) as Record<
          string,
          { index: number; data?: string; pipes?: unknown[] }
        >;
        const paramTypes = (Reflect.getMetadata(
          'design:paramtypes',
          proto,
          name,
        ) ?? []) as (new () => unknown)[];
        const route: ActualRoute = {
          key: `${method.toUpperCase()} ${path}`,
          method,
          path,
          isPublic: meta<boolean>(IS_PUBLIC_KEY) === true,
          roles: meta<string[]>(ROLES_KEY) ?? [],
          successCode:
            (Reflect.getMetadata(HTTP_CODE_METADATA, handler) as number) ??
            (method === 'post' ? 201 : 200),
          pathParams: [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]),
          parseIntParams: [],
          hasFile: false,
        };
        for (const [argKey, arg] of Object.entries(args)) {
          const type = argKey.split(':')[0];
          if (type === PARAMTYPE.BODY && !arg.data) {
            route.bodyDto = paramTypes[arg.index];
          } else if (type === PARAMTYPE.QUERY && !arg.data) {
            route.queryDto = paramTypes[arg.index];
          } else if (type === PARAMTYPE.FILE) {
            route.hasFile = true;
          } else if (type === PARAMTYPE.PARAM && arg.data) {
            const pipes = arg.pipes ?? [];
            if (
              pipes.some(
                (p) =>
                  (typeof p === 'function' ? p.name : p?.constructor?.name) ===
                  'ParseIntPipe',
              )
            ) {
              route.parseIntParams.push(arg.data);
            }
          }
        }
        routes.push(route);
      }
    }
  }
  return routes.sort((a, b) => byString(a.key, b.key));
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Thuộc tính DTO theo class-validator (kể cả kế thừa), true = không bắt buộc:
// có @IsOptional/@ValidateIf, hoặc có giá trị mặc định (ValidationPipe với
// transform: true tạo instance nên trường bị bỏ trống nhận giá trị mặc định).
function dtoFields(dto: new () => unknown): Map<string, boolean> {
  const fields = new Map<string, boolean>();
  const defaults = new dto() as Record<string, unknown>;
  for (const m of getMetadataStorage().getTargetValidationMetadatas(
    dto,
    '',
    true,
    false,
  )) {
    if (!fields.has(m.propertyName)) {
      fields.set(m.propertyName, defaults[m.propertyName] !== undefined);
    }
    if (m.type === 'conditionalValidation') fields.set(m.propertyName, true);
  }
  return fields;
}

const sorted = (values: Iterable<string>) => [...values].sort(byString);

// ---------- Kiểm tra giá trị theo schema OpenAPI (đủ cho tài liệu này) ----------

function makeValidator(doc: OpenAPIObject) {
  const schemas = (doc.components?.schemas ?? {}) as Record<string, Schema>;
  const resolve = (s: Schema): Schema =>
    typeof s.$ref === 'string'
      ? resolve(schemas[s.$ref.replace('#/components/schemas/', '')])
      : s;

  function check(raw: Schema, value: unknown, at: string, out: string[]): void {
    const s = resolve(raw);
    if (value === null) {
      if (s.nullable !== true)
        out.push(`${at}: null nhưng schema không nullable`);
      return;
    }
    if (Array.isArray(s.allOf)) {
      for (const part of s.allOf as Schema[]) check(part, value, at, out);
    }
    if (Array.isArray(s.oneOf)) {
      const ok = (s.oneOf as Schema[]).some((part) => {
        const errs: string[] = [];
        check(part, value, at, errs);
        return errs.length === 0;
      });
      if (!ok) out.push(`${at}: không khớp phương án nào của oneOf`);
    }
    if (Array.isArray(s.enum) && !s.enum.includes(value)) {
      out.push(`${at}: ${JSON.stringify(value)} không thuộc enum`);
    }
    const type = s.type as string | undefined;
    if (type === 'object' || s.properties) {
      if (typeof value !== 'object' || Array.isArray(value)) {
        out.push(
          `${at}: cần object, nhận ${Array.isArray(value) ? 'array' : typeof value}`,
        );
        return;
      }
      const obj = value as Record<string, unknown>;
      const props = (s.properties ?? {}) as Record<string, Schema>;
      for (const req of (s.required ?? []) as string[]) {
        if (!(req in obj)) out.push(`${at}.${req}: thiếu trường bắt buộc`);
      }
      if (s.properties) {
        for (const [k, v] of Object.entries(obj)) {
          if (!(k in props))
            out.push(`${at}.${k}: trường không có trong schema`);
          else check(props[k], v, `${at}.${k}`, out);
        }
      }
    } else if (type === 'array') {
      if (!Array.isArray(value)) {
        out.push(`${at}: cần array, nhận ${typeof value}`);
        return;
      }
      value.forEach((item, i) =>
        check((s.items ?? {}) as Schema, item, `${at}[${i}]`, out),
      );
    } else if (type === 'integer') {
      if (!Number.isInteger(value)) out.push(`${at}: cần integer`);
    } else if (type === 'number') {
      if (typeof value !== 'number') out.push(`${at}: cần number`);
    } else if (type === 'string') {
      if (typeof value !== 'string') out.push(`${at}: cần string`);
    } else if (type === 'boolean') {
      if (typeof value !== 'boolean') out.push(`${at}: cần boolean`);
    }
  }

  return { resolve, check };
}

// Thân response theo đúng content-type đã khai báo trong tài liệu.
function checkResponse(
  validator: ReturnType<typeof makeValidator>,
  op: Operation,
  key: string,
  res: Response,
): string[] {
  const out: string[] = [];
  const doc = op.responses[String(res.status)];
  if (!doc) return [`${key}: mã ${res.status} không có trong tài liệu`];
  const hasBody = res.text !== undefined && res.text !== '';
  if (!doc.content) {
    if (hasBody)
      out.push(`${key} ${res.status}: có body nhưng tài liệu không khai báo`);
    return out;
  }
  if (!hasBody) {
    out.push(
      `${key} ${res.status}: tài liệu khai báo body nhưng response rỗng`,
    );
    return out;
  }
  const actualType = String(res.headers['content-type'] ?? '').split(';')[0];
  if (!(actualType in doc.content)) {
    out.push(
      `${key} ${res.status}: content-type ${actualType}, tài liệu khai báo ${Object.keys(doc.content).join(', ')}`,
    );
    return out;
  }
  const schema = doc.content[actualType].schema;
  if (schema) {
    const value: unknown =
      actualType === 'application/json' ? res.body : res.text;
    validator.check(schema, value, `${key} ${res.status}`, out);
  }
  return out;
}

// ---------- Thiếu sót đã biết (chưa sửa, đã báo cáo) ----------

// Tài liệu thiếu hoặc chưa chính xác khi so với code. Mỗi mục là một thiếu sót.
const KNOWN_DOC_GAPS = [
  'DELETE /admin/recipes/{id}: 204 lại khai báo body',
  'DELETE /admin/recipes/{id}: chưa có summary',
  'DELETE /admin/reviews/{id}: 204 lại khai báo body',
  'DELETE /admin/reviews/{id}: chưa có summary',
  'DELETE /admin/reviews/{id}: thiếu 400 (ParseIntPipe)',
  'DELETE /shopping-items/{id}: 204 lại khai báo body',
  'DELETE /shopping-items/{id}: chưa có summary',
  'DELETE /shopping-items/{id}: thiếu 400 (ParseIntPipe)',
  'GET /: chưa có summary',
  'GET /admin/reviews: chưa có summary',
  'GET /admin/reviews: schema 2xx chung chung ({ type: object })',
  'GET /admin/reviews: thiếu 400 (DTO query)',
  'GET /admin/users: chưa có summary',
  'GET /admin/users: schema 2xx chung chung ({ type: object })',
  'GET /admin/users: thiếu 400 (DTO query)',
  'GET /ingredients/autocomplete: chưa có summary',
  'GET /ingredients/autocomplete: schema 2xx chung chung ({ type: object })',
  'GET /ingredients/autocomplete: thiếu 400 (DTO query)',
  'GET /shopping-items: chưa có summary',
  'GET /shopping-items: schema 2xx chung chung ({ type: object })',
  'PATCH /admin/users/{id}/role: chưa có summary',
  'PATCH /admin/users/{id}/role: schema 2xx chung chung ({ type: object })',
  'PATCH /admin/users/{id}/role: thiếu 400 (DTO body, ParseIntPipe)',
  'PATCH /shopping-items/{id}: chưa có summary',
  'PATCH /shopping-items/{id}: schema 2xx chung chung ({ type: object })',
  'PATCH /shopping-items/{id}: thiếu 400 (DTO body, ParseIntPipe)',
  'POST /shopping-items: chưa có summary',
  'POST /shopping-items: schema 2xx chung chung ({ type: object })',
  'POST /shopping-items: thiếu 400 (DTO body)',
  'POST /shopping-items/from-recipe/{id}: chưa có summary',
  'POST /shopping-items/from-recipe/{id}: schema 2xx chung chung ({ type: object })',
  'POST /shopping-items/from-recipe/{id}: thiếu 400 (DTO query)',
];

// Response thật không khớp tài liệu.
const KNOWN_RESPONSE_GAPS = [
  // 204 No Content không có body, nhưng tài liệu khai content { type: object }.
  'DELETE /admin/recipes/{id} 204: tài liệu khai báo body nhưng response rỗng',
  'DELETE /admin/reviews/{id} 204: tài liệu khai báo body nhưng response rỗng',
  'DELETE /shopping-items/{id} 204: tài liệu khai báo body nhưng response rỗng',
  // Handler trả chuỗi nên Express gửi text/html; tài liệu ghi application/json.
  'GET / 200: content-type text/html, tài liệu khai báo application/json',
  // API trả MẢNG nhưng tài liệu (không khai @ApiOkResponse) ghi { type: object }.
  'GET /ingredients/autocomplete 200: cần object, nhận array',
  'GET /shopping-items 200: cần object, nhận array',
  'POST /shopping-items/from-recipe/{id} 201: cần object, nhận array',
];
const isKnownResponseGap = (problem: string) =>
  KNOWN_RESPONSE_GAPS.includes(problem);

describe('Swagger (integration, Nhóm 6)', () => {
  let t: TestApp;
  let doc: OpenAPIObject;
  let routes: ActualRoute[];
  let plainDocsStatus: { json: number; ui: number };
  let validator: ReturnType<typeof makeValidator>;

  const http = () => request(t.app.getHttpServer());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const opOf = (key: string): Operation => {
    const [method, path] = key.split(' ');
    return (doc.paths[path] as Record<string, Operation>)[method.toLowerCase()];
  };
  const docKeys = () =>
    Object.entries(doc.paths)
      .flatMap(([path, ops]) =>
        Object.keys(ops as object).map((m) => `${m.toUpperCase()} ${path}`),
      )
      .sort(byString);
  // Đường dẫn gọi thật: thay {id} bằng 1.
  const urlOf = (key: string) => key.split(' ')[1].replace(/\{\w+\}/g, '1');
  const send = (key: string, token?: string) => {
    const method = key.split(' ')[0].toLowerCase() as
      'get' | 'post' | 'patch' | 'delete';
    const req = http()[method](urlOf(key));
    if (token) void req.set(bearer(token));
    return method === 'get' || method === 'delete' ? req : req.send({});
  };

  beforeAll(async () => {
    // App không gọi setupSwagger (như main.ts khi biến môi trường bỏ trống).
    // Đóng xong mới tạo app chính để hai app không chạy song song.
    const plain = await createTestApp();
    try {
      const server = plain.app.getHttpServer();
      plainDocsStatus = {
        json: (await request(server).get(`/${SWAGGER_PATH}-json`)).status,
        ui: (await request(server).get(`/${SWAGGER_PATH}`)).status,
      };
    } finally {
      await plain.close();
    }

    // Giống main.ts khi SWAGGER_ENABLED=true: gắn Swagger trước khi app chạy.
    let built: OpenAPIObject | undefined;
    t = await createTestApp({
      beforeInit: (app) => {
        built = setupSwagger(app);
      },
    });
    doc = built!;
    await resetDatabase(t.prisma);
    routes = collectRoutes(t.app.get(ModulesContainer));
    validator = makeValidator(doc);
  });

  afterAll(async () => {
    if (t) {
      await resetDatabase(t.prisma);
      await t.close();
    }
  });

  // ---------- Cấu hình chung ----------

  describe('Cấu hình và phục vụ tài liệu', () => {
    it('mặc định không có /docs; main.ts chỉ bật khi SWAGGER_ENABLED=true', () => {
      expect(plainDocsStatus).toEqual({ json: 404, ui: 404 });
      const main = readFileSync(join(BACKEND_DIR, 'src', 'main.ts'), 'utf8');
      expect(main).toMatch(
        /if \(process\.env\.SWAGGER_ENABLED === 'true'\) \{\s*setupSwagger\(app\);\s*\}/,
      );
      expect(main.match(/setupSwagger\(/g)).toHaveLength(1);
      const example = readFileSync(join(BACKEND_DIR, '.env.example'), 'utf8');
      expect(example).toMatch(/^SWAGGER_ENABLED=$/m);
    });

    it('GET /docs-json trả đúng tài liệu; GET /docs trả Swagger UI (HTML)', async () => {
      const json = await http().get(`/${SWAGGER_PATH}-json`);
      expect(json.status).toBe(200);
      expect(json.body).toEqual(JSON.parse(JSON.stringify(doc)));

      const ui = await http().get(`/${SWAGGER_PATH}`).redirects(1);
      expect(ui.status).toBe(200);
      expect(ui.headers['content-type']).toMatch(/text\/html/);
    });

    it('plugin trong test dùng đúng options của nest-cli.json', () => {
      const cli = JSON.parse(
        readFileSync(join(BACKEND_DIR, 'nest-cli.json'), 'utf8'),
      ) as {
        compilerOptions: { plugins: { name: string; options?: unknown }[] };
      };
      const plugin = cli.compilerOptions.plugins.find(
        (p) => p.name === '@nestjs/swagger',
      );
      expect(plugin?.options ?? {}).toEqual(transformer.OPTIONS);
    });

    it('OpenAPI 3, có tiêu đề/phiên bản, scheme bearer JWT', () => {
      expect(doc.openapi).toMatch(/^3\./);
      expect(doc.info).toMatchObject({
        title: 'Recipe App API',
        version: '1.0',
      });
      expect(doc.components?.securitySchemes).toEqual({
        bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      });
    });

    it('mọi $ref đều trỏ tới schema có thật; operationId không trùng; mọi thao tác có tag', () => {
      const schemas = doc.components?.schemas ?? {};
      const broken: string[] = [];
      (function walk(node: unknown) {
        if (!node || typeof node !== 'object') return;
        const ref = (node as { $ref?: unknown }).$ref;
        if (typeof ref === 'string') {
          const name = ref.replace('#/components/schemas/', '');
          if (!(name in schemas)) broken.push(ref);
        }
        Object.values(node).forEach(walk);
      })(doc);
      expect(broken).toEqual([]);

      const ops = docKeys().map(opOf);
      const ids = ops.map((op) => op.operationId);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ops.filter((op) => !op.tags?.length)).toEqual([]);
    });
  });

  // ---------- Đối chiếu tĩnh với metadata của NestJS ----------

  describe('Đối chiếu với route thực tế', () => {
    it('tài liệu có đúng và đủ 38 thao tác (route + method) mà app đăng ký', () => {
      expect(routes).toHaveLength(38);
      expect(docKeys()).toEqual(routes.map((r) => r.key));
    });

    it('từng route: JWT, quyền ADMIN, path/query param, body và mã 2xx khớp code', () => {
      const problems: string[] = [];
      const add = (route: ActualRoute, msg: string) =>
        problems.push(`${route.key}: ${msg}`);

      for (const route of routes) {
        const op = opOf(route.key);
        const params = op.parameters ?? [];

        // JWT: route không @Public phải có khoá bearer và 401.
        const secured = (op.security ?? []).some((s) => 'bearer' in s);
        if (secured === route.isPublic)
          add(route, `security bearer = ${secured}`);
        if (!route.isPublic && !op.responses['401']) add(route, 'thiếu 401');

        // RolesGuard: route @Roles(ADMIN) phải có 403.
        if (route.roles.length > 0 && !op.responses['403'])
          add(route, 'thiếu 403');

        // Path param.
        const docPath = params.filter((p) => p.in === 'path');
        if (
          JSON.stringify(sorted(docPath.map((p) => p.name))) !==
          JSON.stringify(sorted(route.pathParams))
        ) {
          add(route, `path param ${docPath.map((p) => p.name).join()}`);
        }
        if (docPath.some((p) => p.required !== true))
          add(route, 'path param không bắt buộc');

        // Query: đúng tên và bắt buộc theo DTO; route không có DTO thì không có query.
        const docQuery = new Map(
          params
            .filter((p) => p.in === 'query')
            .map((p) => [p.name, p.required === true]),
        );
        const query = route.queryDto ? dtoFields(route.queryDto) : new Map();
        if (
          JSON.stringify(sorted(docQuery.keys())) !==
          JSON.stringify(sorted(query.keys()))
        ) {
          add(
            route,
            `query ${sorted(docQuery.keys()).join()} ≠ DTO ${sorted(query.keys()).join()}`,
          );
        }
        for (const [name, optional] of query) {
          if (docQuery.get(name) === optional)
            add(route, `query ${name}: required sai`);
        }

        // Body.
        if (route.hasFile) {
          const multipart = op.requestBody?.content['multipart/form-data']
            ?.schema as
            | { required?: string[]; properties?: Record<string, Schema> }
            | undefined;
          if (
            !multipart?.properties?.file ||
            !multipart.required?.includes('file')
          ) {
            add(route, 'thiếu multipart field file');
          }
        } else if (route.bodyDto) {
          const ref = op.requestBody?.content['application/json']?.schema?.$ref;
          if (ref !== `#/components/schemas/${route.bodyDto.name}`) {
            add(route, `body $ref ${String(ref)}`);
          } else {
            const schema = validator.resolve({ $ref: ref }) as {
              properties?: Record<string, unknown>;
              required?: string[];
            };
            const fields = dtoFields(route.bodyDto);
            const docProps = sorted(Object.keys(schema.properties ?? {}));
            if (
              JSON.stringify(docProps) !== JSON.stringify(sorted(fields.keys()))
            ) {
              add(
                route,
                `body ${docProps.join()} ≠ DTO ${sorted(fields.keys()).join()}`,
              );
            }
            const required = sorted(
              [...fields].filter(([, optional]) => !optional).map(([k]) => k),
            );
            if (
              JSON.stringify(sorted(schema.required ?? [])) !==
              JSON.stringify(required)
            ) {
              add(
                route,
                `body required ${String(schema.required)} ≠ DTO ${required.join()}`,
              );
            }
          }
          if (op.requestBody?.required !== true)
            add(route, 'requestBody không bắt buộc');
        } else if (op.requestBody) {
          add(route, 'có requestBody nhưng route không nhận body');
        }

        // Mã thành công: đúng một mã 2xx, bằng @HttpCode hoặc mặc định của NestJS.
        const ok = Object.keys(op.responses).filter((c) => c.startsWith('2'));
        if (
          JSON.stringify(ok) !== JSON.stringify([String(route.successCode)])
        ) {
          add(route, `2xx ${ok.join()} ≠ ${route.successCode}`);
        }
      }

      expect(problems).toEqual([]);
    });

    it('thiếu sót tài liệu khớp đúng danh sách đã biết (KNOWN_DOC_GAPS)', () => {
      const gaps: string[] = [];
      for (const route of routes) {
        const op = opOf(route.key);
        if (!op.summary) gaps.push(`${route.key}: chưa có summary`);

        const ok = op.responses[String(route.successCode)];
        const schema = ok?.content?.['application/json']?.schema;
        if (route.successCode === 204) {
          if (ok?.content) gaps.push(`${route.key}: 204 lại khai báo body`);
        } else if (!ok?.content) {
          gaps.push(`${route.key}: 2xx thiếu schema`);
        } else if (schema && JSON.stringify(schema) === '{"type":"object"}') {
          gaps.push(`${route.key}: schema 2xx chung chung ({ type: object })`);
        }

        // Route có ValidationPipe (DTO) hoặc ParseIntPipe đều có thể trả 400.
        const sources = [
          route.bodyDto && 'DTO body',
          route.queryDto && 'DTO query',
          route.parseIntParams.length > 0 && 'ParseIntPipe',
        ].filter(Boolean);
        if (sources.length > 0 && !op.responses['400']) {
          gaps.push(`${route.key}: thiếu 400 (${sources.join(', ')})`);
        }
      }
      expect(gaps.sort()).toEqual([...KNOWN_DOC_GAPS].sort());
    });

    it('thông báo lỗi trong ví dụ có thật trong code (không bịa message)', () => {
      // Nguồn: mã nguồn trừ phần tài liệu Swagger và unit test.
      const files: string[] = [];
      (function walk(dir: string) {
        for (const name of readdirSync(dir)) {
          const full = join(dir, name);
          if (statSync(full).isDirectory()) {
            if (name !== 'generated' && name !== 'swagger') walk(full);
          } else if (
            name.endsWith('.ts') &&
            !name.endsWith('.spec.ts') &&
            !name.endsWith('.swagger.ts')
          ) {
            files.push(full);
          }
        }
      })(join(BACKEND_DIR, 'src'));
      // Bỏ phần decorator @Api...(...) trong controller để không tự khớp chính nó.
      const corpus = files
        .map((f) => {
          // Chuẩn hoá CRLF -> LF: checkout trên Windows (core.autocrlf) có CRLF,
          // khi đó regex bên dưới không khớp và decorator không bị bỏ.
          const text = readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
          return f.endsWith('.controller.ts')
            ? text.replace(/@Api\w*\([\s\S]*?\n {2}\)\n/g, '')
            : text;
        })
        .join('\n');
      // Message do NestJS sinh ra, hoặc ghép từ biến lúc chạy.
      const generated = [
        'Unauthorized',
        'Validation failed (numeric string is expected)',
        TOO_LARGE_MESSAGE,
        /^Mã xác nhận không đúng\. Bạn còn \d lần thử$/,
        // parseDateOnly(value, field) trong meal-plan/meal-plan.utils.ts:
        // `${field} không hợp lệ (ngày không tồn tại)`, field là from/to (findRange)
        // hoặc Ngày (create) trong meal-plan/meal-plan.service.ts.
        /^(from|to|Ngày) không hợp lệ \(ngày không tồn tại\)$/,
        // meal-plan/meal-plan.service.ts (findRange):
        // `Chỉ xem được tối đa ${MAX_RANGE_DAYS} ngày mỗi lần`.
        /^Chỉ xem được tối đa \d+ ngày mỗi lần$/,
      ];

      const messages = new Set<string>();
      (function walk(node: unknown) {
        if (!node || typeof node !== 'object') return;
        const value = (node as { value?: { message?: unknown } }).value;
        const msg = value?.message ?? (node as { message?: unknown }).message;
        if (typeof msg === 'string') messages.add(msg);
        if (Array.isArray(msg))
          msg.forEach((m) => typeof m === 'string' && messages.add(m));
        Object.values(node).forEach(walk);
      })(
        docKeys()
          .map(opOf)
          .map((op) => op.responses),
      );

      const unknown = [...messages].filter(
        (m) =>
          !corpus.includes(m) &&
          !generated.some((g) => (typeof g === 'string' ? g === m : g.test(m))),
      );
      expect(messages.size).toBeGreaterThan(30);
      expect(unknown).toEqual([]);
    });
  });

  // ---------- Gọi HTTP thật ----------

  describe('Hành vi thực tế khớp tài liệu', () => {
    it('không token: route có khoá → 401 đúng schema; route public không đòi token', async () => {
      const problems: string[] = [];
      for (const key of docKeys()) {
        const op = opOf(key);
        const secured = (op.security ?? []).some((s) => 'bearer' in s);
        const res = await send(key);
        if (res.status === 404 && !secured)
          problems.push(`${key}: route không tồn tại`);
        if (secured !== (res.status === 401)) {
          problems.push(`${key}: secured=${secured}, nhận ${res.status}`);
          continue;
        }
        // Public gửi body rỗng → 400 (hoặc 200 với GET /); mã đó phải có trong tài liệu.
        problems.push(
          ...checkResponse(validator, op, key, res).filter(
            (p) => !isKnownResponseGap(p),
          ),
        );
      }
      expect(problems).toEqual([]);
    });

    it('USER gọi route ADMIN → 403 đúng schema; route không ADMIN thì không 403 vì vai trò', async () => {
      // Tạo user ngay trong test: test luồng thành công có resetDatabase và
      // --randomize có thể cho nó chạy trước.
      const userToken = (await createAuthedUser(t.app)).token;
      const problems: string[] = [];
      for (const route of routes.filter((r) => !r.isPublic)) {
        const res = await send(route.key, userToken);
        const admin = route.roles.length > 0;
        if (admin) {
          if (res.status !== 403)
            problems.push(`${route.key}: nhận ${res.status}`);
          problems.push(
            ...checkResponse(validator, opOf(route.key), route.key, res),
          );
        } else if (
          res.status === 403 &&
          (res.body as { message?: string }).message ===
            'Bạn không có quyền thực hiện thao tác này'
        ) {
          problems.push(`${route.key}: USER bị RolesGuard chặn`);
        }
      }
      expect(routes.filter((r) => r.roles.length > 0)).toHaveLength(5);
      expect(problems).toEqual([]);
    });

    it('luồng thành công của cả 38 thao tác: mã 2xx và body khớp tài liệu', async () => {
      await resetDatabase(t.prisma);
      const results = new Map<string, Response>();
      const call = async (
        key: string,
        url: string,
        opts: { token?: string; body?: unknown; attach?: boolean } = {},
      ) => {
        const method = key.split(' ')[0].toLowerCase() as
          'get' | 'post' | 'patch' | 'delete';
        let req = http()[method](url);
        if (opts.token) req = req.set(bearer(opts.token));
        if (opts.attach) {
          req = req.attach('file', Buffer.from('89504e470d0a1a0a', 'hex'), {
            filename: 'a.png',
            contentType: 'image/png',
          });
        } else if (opts.body !== undefined) {
          req = req.send(opts.body as object);
        }
        const res = await req;
        results.set(key, res);
        return res;
      };

      // Auth
      await call('GET /', '/');
      const email = `swagger.${Date.now()}@it.example.test`;
      const reg = await call('POST /auth/register', '/auth/register', {
        body: { email, password: 'Passw0rd123', name: 'Swagger' },
      });
      const userId = (reg.body as { id: number }).id;
      await call('POST /auth/forgot-password', '/auth/forgot-password', {
        body: { email },
      });
      const verify = await call(
        'POST /auth/verify-reset-otp',
        '/auth/verify-reset-otp',
        {
          body: { email, otp: t.mailer.lastOtpFor(email) },
        },
      );
      await call('POST /auth/reset-password', '/auth/reset-password', {
        body: {
          resetToken: (verify.body as { resetToken: string }).resetToken,
          newPassword: 'NewPassw0rd123',
        },
      });
      const login = await call('POST /auth/login', '/auth/login', {
        body: { email, password: 'NewPassw0rd123' },
      });
      const token = (login.body as { accessToken: string }).accessToken;
      await call('GET /auth/profile', '/auth/profile', { token });
      await call('PATCH /auth/profile', '/auth/profile', {
        token,
        body: { name: 'Swagger 2' },
      });

      // Recipes
      await t.prisma.ingredient.create({
        data: { nameVi: 'Trứng gà', nameEn: 'egg' },
      });
      const created = await call('POST /recipes', '/recipes', {
        token,
        body: {
          title: 'Trứng chiên',
          servings: 2,
          steps: ['Đánh trứng'],
          ingredients: [{ nameVi: 'Trứng gà', quantity: 2, unit: 'quả' }],
        },
      });
      const recipeId = (created.body as { id: string }).id;
      await call('GET /recipes/search', '/recipes/search?name=trứng', {
        token,
      });
      await call('GET /recipes/popular', '/recipes/popular', { token });
      await call('GET /recipes/mine', '/recipes/mine', { token });
      await call('GET /recipes/{id}', `/recipes/${recipeId}?source=LOCAL`, {
        token,
      });
      await call('PATCH /recipes/{id}', `/recipes/${recipeId}`, {
        token,
        body: { title: 'Trứng chiên hành' },
      });
      await call(
        'GET /ingredients/autocomplete',
        '/ingredients/autocomplete?q=trứng',
        {
          token,
        },
      );

      // Reviews
      const reviewUrl = `/recipes/${recipeId}/reviews?source=LOCAL`;
      await call('POST /recipes/{id}/reviews', reviewUrl, {
        token,
        body: { rating: 5, comment: 'Ngon' },
      });
      await call('GET /recipes/{id}/reviews', reviewUrl, { token });
      await call('GET /reviews/mine', '/reviews/mine', { token });
      await call('DELETE /recipes/{id}/reviews', reviewUrl, { token });
      // Đánh giá lại (không ghi vào kết quả) để ADMIN có đánh giá để xoá.
      await http()
        .post(reviewUrl)
        .set(bearer(token))
        .send({ rating: 4 })
        .expect(200);

      // Favorites
      const fav = await call('POST /favorites', '/favorites', {
        token,
        body: { recipeId, source: 'LOCAL' },
      });
      await call('GET /favorites', '/favorites', { token });
      await call(
        'DELETE /favorites/{id}',
        `/favorites/${(fav.body as { id: number }).id}`,
        {
          token,
        },
      );

      // Media (MediaService là fake, không gọi Cloudinary)
      await call('POST /media/images', '/media/images', {
        token,
        attach: true,
      });

      // Shopping Items
      const item = await call('POST /shopping-items', '/shopping-items', {
        token,
        body: { name: 'Hành lá', quantity: '1 bó' },
      });
      const itemId = (item.body as { id: number }).id;
      await call(
        'POST /shopping-items/from-recipe/{id}',
        `/shopping-items/from-recipe/${recipeId}?source=LOCAL`,
        { token },
      );
      await call('GET /shopping-items', '/shopping-items', { token });
      await call('PATCH /shopping-items/{id}', `/shopping-items/${itemId}`, {
        token,
        body: { checked: true },
      });
      await call('DELETE /shopping-items/{id}', `/shopping-items/${itemId}`, {
        token,
      });

      // Meal Plans
      const meal = await call('POST /meal-plan', '/meal-plan', {
        token,
        body: {
          recipeId,
          source: 'LOCAL',
          date: '2026-03-10',
          mealSlot: 'lunch',
        },
      });
      const mealId = (meal.body as { id: number }).id;
      await call('GET /meal-plan', '/meal-plan?from=2026-03-01&to=2026-03-31', {
        token,
      });
      await call('PATCH /meal-plan/{id}', `/meal-plan/${mealId}`, {
        token,
        body: { recipeId, source: 'LOCAL' },
      });
      await call('DELETE /meal-plan/{id}', `/meal-plan/${mealId}`, { token });

      // Admin (ADMIN tạo bằng Prisma, chỉ trong recipe_it)
      const admin = await createAuthedUser(t.app, { name: 'Admin' });
      await t.prisma.user.update({
        where: { id: admin.id },
        data: { role: 'ADMIN' },
      });
      const adminToken = admin.token;
      await call('GET /admin/users', '/admin/users', { token: adminToken });
      await call(
        'PATCH /admin/users/{id}/role',
        `/admin/users/${userId}/role`,
        {
          token: adminToken,
          body: { role: 'USER' },
        },
      );
      await call('GET /admin/reviews', '/admin/reviews', { token: adminToken });
      const reviewRow = await t.prisma.recipeReview.findFirstOrThrow();
      await call(
        'DELETE /admin/reviews/{id}',
        `/admin/reviews/${reviewRow.id}`,
        {
          token: adminToken,
        },
      );

      // Xoá công thức cuối cùng: của tác giả, rồi của ADMIN với công thức khác.
      await call('DELETE /recipes/{id}', `/recipes/${recipeId}`, { token });
      const other = await t.prisma.recipe.create({
        data: { authorId: userId, title: 'Khác', servings: 1, steps: 'Bước 1' },
      });
      await call('DELETE /admin/recipes/{id}', `/admin/recipes/${other.id}`, {
        token: adminToken,
      });

      // Đối chiếu.
      expect(sorted(results.keys())).toEqual(docKeys());
      const problems: string[] = [];
      for (const route of routes) {
        const res = results.get(route.key)!;
        if (res.status !== route.successCode) {
          problems.push(
            `${route.key}: nhận ${res.status} ${JSON.stringify(res.body)}`,
          );
          continue;
        }
        problems.push(
          ...checkResponse(validator, opOf(route.key), route.key, res),
        );
      }
      expect(problems.sort()).toEqual([...KNOWN_RESPONSE_GAPS].sort());
    });
  });
});
