import { createRoot } from "react-dom/client";
import { App } from "./App";

export function boot(el: HTMLElement) {
  createRoot(el).render(<App />);
}
