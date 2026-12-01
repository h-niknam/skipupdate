// Points the bare specifiers the SDK and the generated code import at stand-ins and at our build, like Metro would
// in an app. Imported first by the test files that load dist/index.js.
import { registerHooks } from "node:module";

const targets = {
  react: new URL("./react.mjs", import.meta.url).href,
  "react-native": new URL("./react-native.mjs", import.meta.url).href,
  "skipupdate-react-native": new URL("../../dist/index.js", import.meta.url).href,
};
registerHooks({
  resolve: (specifier, context, next) => (specifier in targets ? { url: targets[specifier], shortCircuit: true } : next(specifier, context)),
});
