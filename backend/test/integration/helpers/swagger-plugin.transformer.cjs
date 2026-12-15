// Áp dụng plugin @nestjs/swagger (giống nest-cli.json) khi ts-jest biên dịch,
// để tài liệu Swagger sinh ra trong Integration Test giống hệt bản `nest build`:
// plugin tự thêm thuộc tính DTO và mô tả response từ kiểu trả về.
// Chỉ ảnh hưởng metadata Swagger, không đổi hành vi của code.
// Giữ options ĐỒNG BỘ với compilerOptions.plugins trong nest-cli.json
// (test Swagger có kiểm tra điều này).
const plugin = require('@nestjs/swagger/plugin');

const OPTIONS = { classValidatorShim: true };

module.exports = {
  name: 'nestjs-swagger-plugin',
  // Đổi version khi đổi OPTIONS để ts-jest bỏ cache cũ.
  version: 1,
  OPTIONS,
  factory: (tsCompiler) => plugin.before(OPTIONS, tsCompiler.program),
};
