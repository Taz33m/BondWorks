//! Rune market graphics for the web desk. Only presentation data enters this module.
#![forbid(unsafe_code)]
use rune_core::{color::Color, tok};
use rune_shape::{Gradient, GradientKind, Op, Shape};
use wasm_bindgen::prelude::*;
use web_sys::CanvasRenderingContext2d as Canvas;

type Point = [f32; 2];
fn mint() -> Color {
    Color::srgb_u8(103, 227, 192)
}

// Small Canvas2D adapter for the subset of Rune's vector operations used in this desk.
fn path(c: &Canvas, points: &[Point]) {
    c.begin_path();
    for &[x, y] in points {
        c.line_to(x.into(), y.into());
    }
}

fn draw(c: &Canvas, scene: Shape) -> Result<(), JsValue> {
    c.set_line_join("round");
    c.set_line_cap("round");
    for op in &scene.ops {
        match op {
            Op::Stroke {
                points,
                width,
                color,
                ..
            } => {
                path(c, points);
                c.set_line_width((*width).into());
                c.set_stroke_style_str(&color.hex());
                c.stroke();
            }
            Op::FillGradient { points, gradient } => {
                let ramp = scene.gradient(*gradient);
                let GradientKind::Linear {
                    start: [x, y],
                    end: [u, v],
                } = ramp.kind()
                else {
                    return Err("Expected a linear gradient".into());
                };
                let style = c.create_linear_gradient(x.into(), y.into(), u.into(), v.into());
                for &(offset, color) in ramp.stops() {
                    style.add_color_stop(offset, &color.hex())?;
                }
                path(c, points);
                c.set_fill_style_canvas_gradient(&style);
                c.fill();
            }
            Op::Rect {
                rect: [x, y, w, h],
                radius,
                color,
            } => {
                c.set_fill_style_str(&color.hex());
                if *radius > 0. {
                    c.begin_path();
                    c.arc(
                        (x + radius).into(),
                        (y + radius).into(),
                        (*radius).into(),
                        0.,
                        std::f64::consts::TAU,
                    )?;
                    c.fill();
                } else {
                    c.fill_rect((*x).into(), (*y).into(), (*w).into(), (*h).into());
                }
            }
            _ => return Err("Unsupported market drawing primitive".into()),
        }
    }
    Ok(())
}

fn dot(scene: Shape, [x, y]: Point, r: f32, color: Color) -> Shape {
    scene.rounded_rect([x - r, y - r, r * 2., r * 2.], r, color)
}

fn curve(width: f32, height: f32, values: &[f32], focus: usize, elapsed: f32) -> Shape {
    let mut scene = Shape::new();
    if width < 24.
        || height < 24.
        || focus >= values.len()
        || !values.iter().all(|n| (0.0..=1.0).contains(n))
    {
        return scene;
    }
    let w = width - 20.;
    let h = height - 20.;
    let fg = mint();
    let bg = Color::srgb_u8(22, 25, 29);
    for i in 0..=4 {
        let y = 10. + h * i as f32 / 4.;
        scene = scene.rect([10., y.floor(), w, 1.], Color::WHITE.alpha(0.08));
    }
    let points: Vec<_> = values
        .iter()
        .enumerate()
        .map(|(i, rate)| {
            let fraction = if values.len() == 1 {
                0.5
            } else {
                i as f32 / (values.len() - 1) as f32
            };
            [10. + w * fraction, 10. + h * (1. - rate)]
        })
        .collect();
    if points.len() > 1 {
        let mut area = points.clone();
        area.extend([[10. + w, 10. + h], [10., 10. + h]]);
        scene = scene
            .fill_gradient(
                area,
                Gradient::linear(
                    [0., 10.],
                    [0., 10. + h],
                    [(0., fg.alpha(0.31)), (1., fg.alpha(0.005))],
                ),
            )
            .stroke(points.clone(), 2.2, fg);
    }
    let selected = points[focus];
    scene = scene.rect([selected[0] - 0.5, 10., 1., h], fg.alpha(0.45));
    for p in points {
        scene = dot(dot(scene, p, 3.3, fg), p, 1.7, bg);
    }
    // Only the halo responds to motion. The selected yield changes immediately.
    let (halo, _) = tok::motion::SNAPPY.sample(5., 0., 10., elapsed);
    dot(
        dot(
            dot(scene, selected, halo, fg.alpha(0.19)),
            selected,
            5.2,
            fg,
        ),
        selected,
        2.6,
        bg,
    )
}

#[wasm_bindgen]
pub fn draw_curve(
    c: &Canvas,
    w: f32,
    h: f32,
    values: &[f32],
    focus: usize,
    elapsed: f32,
) -> Result<(), JsValue> {
    draw(c, curve(w, h, values, focus, elapsed))
}

// Decorative wireframe on the session screen. This is never used for pricing or rate plots.
fn mesh(w: f32, h: f32) -> Shape {
    let mut scene = Shape::new();
    let blue = Color::srgb_u8(95, 147, 252);
    let point = |i: usize, j: usize| {
        let u = i as f32 / 96.;
        let v = j as f32 / 56.;
        let wave = (6.8 * u + 2.4 * v).sin() * 0.08 + (12. * u - 2. * v).cos() * 0.055;
        let ridge = (-((u - 0.71 + 0.3 * v) * 6.).powi(2)).exp() * (0.31 - 0.13 * v);
        [w * u, h * (0.54 + v * 0.55 + wave - ridge - u * 0.1)]
    };
    for j in 0..=56 {
        let color = mint().mix(blue, j as f32 / 56.);
        let line: Vec<_> = (0..=96).map(|i| point(i, j)).collect();
        scene = scene.stroke(
            line,
            if j % 7 == 0 { 1.25 } else { 0.75 },
            color.alpha(if j % 7 == 0 { 0.86 } else { 0.46 }),
        );
    }
    for i in (0..=96).step_by(2) {
        let line: Vec<_> = (0..=56).map(|j| point(i, j)).collect();
        scene = scene.stroke(line, 0.65, mint().alpha(0.27));
        if i % 12 == 0 {
            for j in (0..50).step_by(14) {
                scene = dot(scene, point(i, j), 1.75, mint().mix(blue, j as f32 / 60.));
            }
        }
    }
    scene
}

#[wasm_bindgen]
pub fn draw_mesh(c: &Canvas, w: f32, h: f32) -> Result<(), JsValue> {
    draw(c, mesh(w, h))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn curve_preserves_tenor_order_and_yield_extremes() {
        let scene = curve(320., 120., &[0., 1., 0.5], 1, 1.);
        let path = scene
            .ops
            .iter()
            .find_map(|op| match op {
                Op::Stroke { points, .. } => Some(points),
                _ => None,
            })
            .unwrap();
        assert_eq!(path, &[[10., 110.], [160., 10.], [310., 60.]]);
    }

    #[test]
    fn single_point_has_no_inferred_path_and_invalid_data_stays_blank() {
        let scene = curve(320., 120., &[0.4], 0, 1.);
        assert!(!scene.is_empty());
        assert!(scene.ops.iter().all(|op| matches!(op, Op::Rect { .. })));
        assert!(curve(320., 120., &[f32::NAN], 0, 1.).is_empty());
        assert!(curve(320., 120., &[], 0, 1.).is_empty());
    }
}
