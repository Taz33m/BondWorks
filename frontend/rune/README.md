# Rune graphics

The desk uses [Rune](https://github.com/anomalyco/rune/tree/109c8fe23f89fed9f46774a1fea90510f7d9df98) to draw the Treasury curve and the decorative wireframe on the session screen. [The Rust module](src/lib.rs) builds a vector scene with Rune shapes, colors and motion, then paints the supported operations with Canvas 2D. Only normalized chart positions, the selected index, elapsed time and display dimensions cross the drawing boundary.

[React](../src/RuneGraphic.tsx) handles sizing and respects reduced motion. The dashboard owns the values, dates, keyboard navigation and accessible labels. If the WebAssembly file fails to load, an SVG still shows the curve and its selected tenor. The wireframe is decorative and can be omitted.

## Rebuilding

Vite and Docker use the checked-in [WebAssembly module, bindings and types](../src/rune). The ordinary frontend build requires no Rust installation. To change the graphics, run these commands from `frontend` with rustup installed.

```sh
rustup toolchain install 1.100.0 --profile minimal --target wasm32-unknown-unknown
cargo +1.100.0 install wasm-bindgen-cli --version 0.2.129 --locked
npm run build:rune
npm run build
```

The [build script](build.sh) runs the Rust tests and builds with the pinned [lockfile](Cargo.lock). Keep the generated files together with source changes. To verify a rebuild against a clean checkout, run `git diff --exit-code -- src/rune`. The [browser tests](../e2e/workstation.spec.ts) cover both the normal renderer and a blocked module.

Rune is used under its [MIT license](LICENSE-Rune).
