declare module './wasm/rust_sim.js' {
  export * from './wasm/rust_sim';
  import initWasm from './wasm/rust_sim';
  export default initWasm;
}
