import { Buffer } from "buffer";
// Solana libs expect Node's Buffer. Set it before any of them load.
(globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;
