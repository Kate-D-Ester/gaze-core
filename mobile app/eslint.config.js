const { defineConfig, globalIgnores } = require("eslint/config")
const expoConfig = require("eslint-config-expo/flat")

module.exports = defineConfig([
  expoConfig,
  globalIgnores([
    "android/**",
    "ios/**",
    "modules/**/android/**",
    "modules/**/ios/**",
    "modules/**/third_party/**",
    "src/domain/binocular/web-scene-core.js",
  ]),
])
