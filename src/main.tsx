import "./polyfills";
import "./styles.css";

// Import the app only after the Buffer polyfill is in place (ESM imports are hoisted).
import("./boot").then(({ boot }) => boot(document.getElementById("root")!));
