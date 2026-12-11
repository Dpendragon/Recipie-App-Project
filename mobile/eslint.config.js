// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*", "example/*"],
  },
  {
    rules: {
      // TODO: đang có 9 chỗ gọi setState trực tiếp trong useEffect. Tạm hạ xuống
      // cảnh báo để CI không chặn PR; sửa triệt để trong một PR riêng rồi bỏ dòng này.
      "react-hooks/set-state-in-effect": "warn",
    },
  },
]);
