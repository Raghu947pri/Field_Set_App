//! Procedural content generated at start-up: simplex/fBm noise, RGBA8
//! equirectangular planet textures (with CPU-built mip chains and normal
//! maps), sphere/ring/starfield meshes, custom WGSL materials (solar plasma,
//! Fresnel atmosphere glow, shadowed rings, billboard stars) and the gizmo
//! overlays for orbits and spin axes. Nothing is loaded from disk.

use std::f32::consts::{FRAC_PI_2, PI, TAU};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Mutex, PoisonError};
use std::time::Instant;

use bevy::asset::RenderAssetUsages;
use bevy::image::{Image, ImageAddressMode, ImageFilterMode, ImageSampler, ImageSamplerDescriptor};
use bevy::pbr::{MaterialPipeline, MaterialPipelineKey, NotShadowCaster, NotShadowReceiver};
use bevy::prelude::*;
use bevy::render::mesh::{Indices, MeshVertexBufferLayoutRef};
use bevy::render::render_resource::{
    AsBindGroup, Extent3d, PrimitiveTopology, RenderPipelineDescriptor, ShaderRef,
    SpecializedMeshPipelineError, TextureDimension, TextureFormat,
};
use bevy::render::view::NoFrustumCulling;
use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};

use crate::camera::MainCamera;
use crate::data::BodyId;
use crate::physics::{
    equatorial_to_scene, light_compensation, moon_orbit_offsets, BodyPart, BodyStates, OrbitPaths, SimClock,
};
use crate::{AppSet, Selection, VisualSettings};

pub struct ProceduralPlugin;

impl Plugin for ProceduralPlugin {
    fn build(&self, app: &mut App) {
        {
            let mut shaders = app.world_mut().resource_mut::<Assets<Shader>>();
            shaders.insert(
                NOISE_SHADER.id(),
                Shader::from_wgsl(NOISE_WGSL, "solar_system/noise.wgsl"),
            );
            shaders.insert(
                SUN_SHADER.id(),
                Shader::from_wgsl(SUN_WGSL, "solar_system/sun.wgsl"),
            );
            shaders.insert(
                GLOW_SHADER.id(),
                Shader::from_wgsl(GLOW_WGSL, "solar_system/glow.wgsl"),
            );
            shaders.insert(
                RING_SHADER.id(),
                Shader::from_wgsl(RING_WGSL, "solar_system/ring.wgsl"),
            );
            shaders.insert(
                STAR_SHADER.id(),
                Shader::from_wgsl(STAR_WGSL, "solar_system/stars.wgsl"),
            );
            shaders.insert(
                CORONA_SHADER.id(),
                Shader::from_wgsl(CORONA_WGSL, "solar_system/corona.wgsl"),
            );
        }

        app.add_plugins((
            MaterialPlugin::<SunMaterial> {
                prepass_enabled: false,
                shadows_enabled: false,
                ..default()
            },
            MaterialPlugin::<GlowMaterial> {
                prepass_enabled: false,
                shadows_enabled: false,
                ..default()
            },
            MaterialPlugin::<RingMaterial> {
                prepass_enabled: false,
                shadows_enabled: false,
                ..default()
            },
            MaterialPlugin::<StarMaterial> {
                prepass_enabled: false,
                shadows_enabled: false,
                ..default()
            },
            MaterialPlugin::<CoronaMaterial> {
                prepass_enabled: false,
                shadows_enabled: false,
                ..default()
            },
        ))
        .init_resource::<TextureProgress>()
        .add_systems(Startup, (spawn_solar_system, spawn_starfield, configure_gizmos))
        .add_systems(
            Update,
            (
                apply_generated_textures,
                update_ring_uniforms,
                face_corona_to_camera,
                follow_camera_with_starfield,
                sync_starfield_visibility,
                draw_orbits,
                draw_spin_axes,
            )
                .in_set(AppSet::Overlay),
        );
    }
}

// ===========================================================================
// Custom materials
// ===========================================================================

const NOISE_SHADER: Handle<Shader> = Handle::weak_from_u128(0x6d1f_43c2_9a0b_4e57_8f12_c0de_0000_0001);
const SUN_SHADER: Handle<Shader> = Handle::weak_from_u128(0x6d1f_43c2_9a0b_4e57_8f12_c0de_0000_0002);
const GLOW_SHADER: Handle<Shader> = Handle::weak_from_u128(0x6d1f_43c2_9a0b_4e57_8f12_c0de_0000_0003);
const RING_SHADER: Handle<Shader> = Handle::weak_from_u128(0x6d1f_43c2_9a0b_4e57_8f12_c0de_0000_0004);
const STAR_SHADER: Handle<Shader> = Handle::weak_from_u128(0x6d1f_43c2_9a0b_4e57_8f12_c0de_0000_0005);
const CORONA_SHADER: Handle<Shader> = Handle::weak_from_u128(0x6d1f_43c2_9a0b_4e57_8f12_c0de_0000_0006);

/// GPU uniform layouts. They live in their own module because encase's
/// `ShaderType` derive emits helper functions that newer compilers report as
/// dead code.
#[allow(dead_code)]
mod uniforms {
    use bevy::math::Vec4;
    use bevy::render::render_resource::ShaderType;

    #[derive(ShaderType, Clone, Copy, Debug)]
    pub struct SunUniform {
        /// Linear colour of the hottest granules.
        pub hot: Vec4,
        /// Linear colour of cooler intergranular lanes and the limb.
        pub cool: Vec4,
        /// x: HDR intensity, y: animation speed, z: sunspot amount, w: limb darkening.
        pub params: Vec4,
    }

    #[derive(ShaderType, Clone, Copy, Debug)]
    pub struct GlowUniform {
        /// rgb: glow colour (linear), a: intensity.
        pub color: Vec4,
        /// rgb: twilight colour along the terminator, a: strength.
        pub twilight: Vec4,
        /// x: planet radius / shell radius, y: optical density,
        /// z: dependence on sunlight (0 = uniform, 1 = day side only), w: falloff exponent.
        pub params: Vec4,
    }

    #[derive(ShaderType, Clone, Copy, Debug)]
    pub struct RingUniform {
        /// xyz: planet centre (world space), w: planet radius.
        pub planet: Vec4,
        /// rgb: colour tint, a: opacity multiplier.
        pub tint: Vec4,
        /// x: lit-face brightness, y: unlit-face brightness, z: ambient floor.
        pub params: Vec4,
    }

    #[derive(ShaderType, Clone, Copy, Debug)]
    pub struct StarUniform {
        /// x: point size multiplier, y: brightness multiplier.
        pub params: Vec4,
    }

    #[derive(ShaderType, Clone, Copy, Debug)]
    pub struct CoronaUniform {
        /// rgb: linear colour, a: intensity.
        pub color: Vec4,
        /// x: quad half-size in solar radii, y: inner scale height,
        /// z: outer scale height (solar radii), w: weight of the outer term.
        pub params: Vec4,
    }
}
pub use uniforms::{CoronaUniform, GlowUniform, RingUniform, StarUniform, SunUniform};

/// Animated, emissive solar plasma (domain-warped fBm granulation,
/// filaments, sunspots and limb darkening), evaluated per pixel on the GPU.
#[derive(Asset, TypePath, AsBindGroup, Clone, Debug)]
pub struct SunMaterial {
    #[uniform(0)]
    pub uniforms: SunUniform,
}

impl Material for SunMaterial {
    fn fragment_shader() -> ShaderRef {
        SUN_SHADER.into()
    }
}

/// Additive Fresnel / optical-depth glow used for planetary atmospheres and
/// the solar corona.
#[derive(Asset, TypePath, AsBindGroup, Clone, Debug)]
pub struct GlowMaterial {
    #[uniform(0)]
    pub uniforms: GlowUniform,
}

impl Material for GlowMaterial {
    fn fragment_shader() -> ShaderRef {
        GLOW_SHADER.into()
    }

    fn alpha_mode(&self) -> AlphaMode {
        AlphaMode::Add
    }
}

/// Camera-facing billboard for the solar corona: brightness falls off
/// exponentially with height above the limb, with faint rotating streamers.
#[derive(Asset, TypePath, AsBindGroup, Clone, Debug)]
pub struct CoronaMaterial {
    #[uniform(0)]
    pub uniforms: CoronaUniform,
}

impl Material for CoronaMaterial {
    fn fragment_shader() -> ShaderRef {
        CORONA_SHADER.into()
    }

    fn alpha_mode(&self) -> AlphaMode {
        AlphaMode::Add
    }

    fn specialize(
        _pipeline: &MaterialPipeline<Self>,
        descriptor: &mut RenderPipelineDescriptor,
        _layout: &MeshVertexBufferLayoutRef,
        _key: MaterialPipelineKey<Self>,
    ) -> Result<(), SpecializedMeshPipelineError> {
        descriptor.primitive.cull_mode = None;
        Ok(())
    }
}

/// Planetary ring with a radial colour/opacity texture, lit/unlit face
/// shading and the planet's shadow computed analytically per pixel.
#[derive(Asset, TypePath, AsBindGroup, Clone, Debug)]
pub struct RingMaterial {
    #[uniform(0)]
    pub uniforms: RingUniform,
    #[texture(1)]
    #[sampler(2)]
    pub texture: Handle<Image>,
}

impl Material for RingMaterial {
    fn fragment_shader() -> ShaderRef {
        RING_SHADER.into()
    }

    fn alpha_mode(&self) -> AlphaMode {
        AlphaMode::Blend
    }

    fn specialize(
        _pipeline: &MaterialPipeline<Self>,
        descriptor: &mut RenderPipelineDescriptor,
        _layout: &MeshVertexBufferLayoutRef,
        _key: MaterialPipelineKey<Self>,
    ) -> Result<(), SpecializedMeshPipelineError> {
        descriptor.primitive.cull_mode = None;
        Ok(())
    }
}

/// Screen-space billboard stars expanded in the vertex shader and pinned to
/// the far plane so they always sit behind the scene.
#[derive(Asset, TypePath, AsBindGroup, Clone, Debug)]
pub struct StarMaterial {
    #[uniform(0)]
    pub uniforms: StarUniform,
}

impl Material for StarMaterial {
    fn vertex_shader() -> ShaderRef {
        STAR_SHADER.into()
    }

    fn fragment_shader() -> ShaderRef {
        STAR_SHADER.into()
    }

    fn alpha_mode(&self) -> AlphaMode {
        AlphaMode::Add
    }

    fn specialize(
        _pipeline: &MaterialPipeline<Self>,
        descriptor: &mut RenderPipelineDescriptor,
        _layout: &MeshVertexBufferLayoutRef,
        _key: MaterialPipelineKey<Self>,
    ) -> Result<(), SpecializedMeshPipelineError> {
        descriptor.primitive.cull_mode = None;
        Ok(())
    }
}

/// Shared WGSL noise library (`#import solar_system::noise::...`).
const NOISE_WGSL: &str = r#"
#define_import_path solar_system::noise

// PCG-style 3D integer hash; returns a pseudo-random vector in [-1, 1]^3.
fn hash33(p: vec3<i32>) -> vec3<f32> {
    var v = bitcast<vec3<u32>>(p) * 1664525u + vec3<u32>(1013904223u);
    v.x = v.x + v.y * v.z;
    v.y = v.y + v.z * v.x;
    v.z = v.z + v.x * v.y;
    v = v ^ (v >> vec3<u32>(16u));
    v.x = v.x + v.y * v.z;
    v.y = v.y + v.z * v.x;
    v.z = v.z + v.x * v.y;
    return vec3<f32>(v) * (2.0 / 4294967295.0) - vec3<f32>(1.0);
}

// Quintic-interpolated 3D gradient noise in roughly [-1, 1].
fn gradient_noise(p: vec3<f32>) -> f32 {
    let i = vec3<i32>(floor(p));
    let f = fract(p);
    let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    let n000 = dot(hash33(i), f);
    let n100 = dot(hash33(i + vec3<i32>(1, 0, 0)), f - vec3<f32>(1.0, 0.0, 0.0));
    let n010 = dot(hash33(i + vec3<i32>(0, 1, 0)), f - vec3<f32>(0.0, 1.0, 0.0));
    let n110 = dot(hash33(i + vec3<i32>(1, 1, 0)), f - vec3<f32>(1.0, 1.0, 0.0));
    let n001 = dot(hash33(i + vec3<i32>(0, 0, 1)), f - vec3<f32>(0.0, 0.0, 1.0));
    let n101 = dot(hash33(i + vec3<i32>(1, 0, 1)), f - vec3<f32>(1.0, 0.0, 1.0));
    let n011 = dot(hash33(i + vec3<i32>(0, 1, 1)), f - vec3<f32>(0.0, 1.0, 1.0));
    let n111 = dot(hash33(i + vec3<i32>(1, 1, 1)), f - vec3<f32>(1.0, 1.0, 1.0));
    let nx00 = mix(n000, n100, u.x);
    let nx10 = mix(n010, n110, u.x);
    let nx01 = mix(n001, n101, u.x);
    let nx11 = mix(n011, n111, u.x);
    return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

// Fractional Brownian motion: summed octaves of gradient noise.
fn fbm(p: vec3<f32>, octaves: i32) -> f32 {
    var sum = 0.0;
    var amplitude = 0.5;
    var q = p;
    for (var i = 0; i < octaves; i = i + 1) {
        sum = sum + amplitude * gradient_noise(q);
        q = q * 2.03 + vec3<f32>(1.7, 9.2, 3.1);
        amplitude = amplitude * 0.5;
    }
    return sum;
}

// Unit-sphere direction for an equirectangular UV (matches the CPU textures).
fn sphere_direction(uv: vec2<f32>) -> vec3<f32> {
    let lon = uv.x * 6.283185307;
    let lat = 1.570796327 - uv.y * 3.141592654;
    return vec3<f32>(cos(lat) * cos(lon), sin(lat), -cos(lat) * sin(lon));
}
"#;

/// Solar photosphere: animated plasma with granulation and sunspots.
const SUN_WGSL: &str = r#"
#import bevy_pbr::{
    forward_io::VertexOutput,
    mesh_view_bindings::{view, globals},
}
#import solar_system::noise::{fbm, gradient_noise, sphere_direction}

struct SunUniform {
    hot: vec4<f32>,
    cool: vec4<f32>,
    params: vec4<f32>,
}

@group(2) @binding(0) var<uniform> sun: SunUniform;

@fragment
fn fragment(in: VertexOutput) -> @location(0) vec4<f32> {
    // Object-space position reconstructed from UVs, so the plasma rotates
    // with the Sun while the noise itself stays seamless.
    let p = sphere_direction(in.uv);
    let t = globals.time * sun.params.y;

    // Large-scale convection warps every finer layer.
    let warp = vec3<f32>(
        fbm(p * 2.1 + vec3<f32>(0.0, t * 0.07, 0.0), 3),
        fbm(p * 2.1 + vec3<f32>(5.2, -t * 0.06, 1.3), 3),
        fbm(p * 2.1 + vec3<f32>(2.9, 7.1, t * 0.065), 3),
    );
    let granules = fbm(p * 18.0 + warp * 3.0 + vec3<f32>(0.0, 0.0, t * 0.22), 4);
    let cells = 1.0 - abs(gradient_noise(p * 46.0 + warp * 5.0 + vec3<f32>(t * 0.35, 0.0, 0.0)));
    let filaments = pow(1.0 - abs(fbm(p * 4.5 + warp * 2.2 - vec3<f32>(t * 0.04), 4)), 5.0);
    var heat = clamp(0.58 + granules * 1.1 + filaments * 0.28 + (cells - 0.6) * 0.35, 0.0, 1.0);

    // Sunspots live in the activity belts between ~5 and ~35 degrees latitude.
    let spot_field = fbm(p * 3.0 + vec3<f32>(11.0, 3.0, t * 0.012), 3);
    let latitude = abs(p.y);
    let belt = smoothstep(0.08, 0.22, latitude) * (1.0 - smoothstep(0.42, 0.58, latitude));
    let umbra = smoothstep(0.22, 0.30, spot_field) * belt * sun.params.z;
    let penumbra = smoothstep(0.16, 0.24, spot_field) * belt * sun.params.z;
    heat = heat * (1.0 - 0.45 * penumbra) * (1.0 - 0.5 * umbra);

    // Limb darkening and reddening towards the edge of the disc.
    let n = normalize(in.world_normal);
    let v = normalize(view.world_position - in.world_position.xyz);
    let mu = clamp(dot(n, v), 0.0, 1.0);
    let limb = 1.0 - sun.params.w * (1.0 - pow(mu, 0.55));

    var color = mix(sun.cool.rgb, sun.hot.rgb, heat);
    color = mix(color * vec3<f32>(1.0, 0.62, 0.35), color, smoothstep(0.0, 0.45, mu));
    return vec4<f32>(color * limb * sun.params.x, 1.0);
}
"#;

/// Atmospheric limb glow: optical depth through a shell around the planet,
/// modulated by the day side and a twilight band at the terminator.
const GLOW_WGSL: &str = r#"
#import bevy_pbr::{
    forward_io::VertexOutput,
    mesh_view_bindings::view,
}

struct GlowUniform {
    color: vec4<f32>,
    twilight: vec4<f32>,
    params: vec4<f32>,
}

@group(2) @binding(0) var<uniform> glow: GlowUniform;

@fragment
fn fragment(in: VertexOutput) -> @location(0) vec4<f32> {
    let n = normalize(in.world_normal);
    let v = normalize(view.world_position - in.world_position.xyz);
    let mu = clamp(dot(n, v), 0.0, 1.0);

    // Squared impact parameter of the view ray, in units of the shell radius.
    let b2 = 1.0 - mu * mu;
    let r2 = glow.params.x * glow.params.x;
    // Path length of the view ray through the shell in front of the planet:
    // Fresnel-like brightening that peaks at the limb and fades outwards.
    var path = sqrt(max(1.0 - b2, 0.0));
    if (b2 < r2) {
        path = path - sqrt(max(r2 - b2, 0.0));
    } else {
        path = 2.0 * path;
    }
    let max_path = 2.0 * sqrt(max(1.0 - r2, 1e-4));
    let optical = clamp(path / max_path, 0.0, 1.0);
    let amount = pow(1.0 - exp(-optical * glow.params.y), glow.params.w);

    // The Sun sits at the world origin.
    let l = normalize(-in.world_position.xyz);
    let ndl = dot(n, l);
    let day = mix(1.0, smoothstep(-0.28, 0.35, ndl), glow.params.z);
    let dusk = (1.0 - smoothstep(0.0, 0.32, abs(ndl + 0.04))) * glow.twilight.a * glow.params.z;

    let color = glow.color.rgb * glow.color.a * day + glow.twilight.rgb * dusk;
    // Alpha 0 with premultiplied blending = purely additive.
    return vec4<f32>(color * amount, 0.0);
}
"#;

/// Solar corona billboard: exponential falloff above the limb plus streamers.
const CORONA_WGSL: &str = r#"
#import bevy_pbr::{
    forward_io::VertexOutput,
    mesh_view_bindings::globals,
}

struct CoronaUniform {
    color: vec4<f32>,
    params: vec4<f32>,
}

@group(2) @binding(0) var<uniform> corona: CoronaUniform;

@fragment
fn fragment(in: VertexOutput) -> @location(0) vec4<f32> {
    let offset = (in.uv - vec2<f32>(0.5)) * 2.0;
    // Distance from the Sun's centre in solar radii.
    let r = length(offset) * corona.params.x;
    let height = max(r - 1.0, 0.0);
    var amount = exp(-height / corona.params.y) + corona.params.w * exp(-height / corona.params.z);
    // Fade out well before the quad's edge so it never shows.
    amount = amount * (1.0 - smoothstep(corona.params.x * 0.7, corona.params.x, r));
    let angle = atan2(offset.y, offset.x);
    let t = globals.time * 0.05;
    let streamers = 0.78 + 0.14 * sin(angle * 5.0 + t) * sin(angle * 3.0 - t * 1.7) + 0.08 * sin(angle * 11.0 - t * 0.6);
    let color = corona.color.rgb * corona.color.a * amount * mix(1.0, streamers, smoothstep(1.0, 1.6, r));
    // Alpha 0 with premultiplied blending = additive.
    return vec4<f32>(color, 0.0);
}
"#;

/// Planetary rings: radial texture, lit/unlit faces and the planet's shadow.
const RING_WGSL: &str = r#"
#import bevy_pbr::{
    forward_io::VertexOutput,
    mesh_view_bindings::view,
}

struct RingUniform {
    planet: vec4<f32>,
    tint: vec4<f32>,
    params: vec4<f32>,
}

@group(2) @binding(0) var<uniform> ring: RingUniform;
@group(2) @binding(1) var ring_texture: texture_2d<f32>;
@group(2) @binding(2) var ring_sampler: sampler;

@fragment
fn fragment(in: VertexOutput) -> @location(0) vec4<f32> {
    let texel = textureSample(ring_texture, ring_sampler, in.uv);
    let p = in.world_position.xyz;
    let l = normalize(-p);
    let n = normalize(in.world_normal);
    let v = normalize(view.world_position - p);

    // Planet shadow: closest approach of the ray towards the Sun to the planet centre.
    let to_planet = ring.planet.xyz - p;
    let along = dot(to_planet, l);
    let closest = sqrt(max(dot(to_planet, to_planet) - along * along, 0.0));
    var shadow = 1.0;
    if (along > 0.0) {
        shadow = smoothstep(ring.planet.w * 0.97, ring.planet.w * 1.03, closest);
    }

    let sun_side = dot(n, l);
    let view_side = dot(n, v);
    var brightness = ring.params.x * (0.62 + 0.38 * sqrt(abs(sun_side)));
    if (sun_side * view_side < 0.0) {
        // Unlit face: forward-scattered light is weaker where the ring is dense.
        brightness = ring.params.y * (1.0 - 0.55 * texel.a);
    }
    let color = texel.rgb * ring.tint.rgb * (brightness * shadow + ring.params.z);
    return vec4<f32>(color, texel.a * ring.tint.a);
}
"#;

/// Starfield billboards: each star is a quad expanded to a fixed pixel size.
const STAR_WGSL: &str = r#"
#import bevy_pbr::{
    mesh_functions::{get_world_from_local, mesh_position_local_to_world},
    view_transformations::position_world_to_clip,
    mesh_view_bindings::view,
}

struct StarUniform {
    params: vec4<f32>,
}

@group(2) @binding(0) var<uniform> stars: StarUniform;

struct Vertex {
    @builtin(instance_index) instance_index: u32,
    @location(0) position: vec3<f32>,
    @location(2) corner: vec2<f32>,
    @location(5) color: vec4<f32>,
};

struct StarVaryings {
    @builtin(position) clip_position: vec4<f32>,
    @location(0) corner: vec2<f32>,
    @location(1) color: vec3<f32>,
};

@vertex
fn vertex(vertex: Vertex) -> StarVaryings {
    let world_from_local = get_world_from_local(vertex.instance_index);
    let world = mesh_position_local_to_world(world_from_local, vec4<f32>(vertex.position, 1.0));
    let clip = position_world_to_clip(world.xyz);
    // Colour alpha carries the star's size in pixels.
    let size_px = vertex.color.a * stars.params.x;
    let offset = vertex.corner * size_px * 2.0 / view.viewport.zw;
    var out: StarVaryings;
    // Depth 0 is the far plane at infinity with Bevy's reverse-Z projection,
    // so stars are hidden by anything else in the scene.
    out.clip_position = vec4<f32>(clip.xy + offset * clip.w, 0.0, clip.w);
    out.corner = vertex.corner;
    out.color = vertex.color.rgb * stars.params.y;
    return out;
}

@fragment
fn fragment(in: StarVaryings) -> @location(0) vec4<f32> {
    let d2 = dot(in.corner, in.corner);
    let core = exp(-d2 * 7.0);
    let halo = exp(-d2 * 2.5) * 0.18;
    let fade = 1.0 - smoothstep(0.7, 1.0, d2);
    return vec4<f32>(in.color * (core + halo) * fade, 0.0);
}
"#;

// ===========================================================================
// CPU noise
// ===========================================================================

const GRAD3: [[f32; 3]; 12] = [
    [1.0, 1.0, 0.0],
    [-1.0, 1.0, 0.0],
    [1.0, -1.0, 0.0],
    [-1.0, -1.0, 0.0],
    [1.0, 0.0, 1.0],
    [-1.0, 0.0, 1.0],
    [1.0, 0.0, -1.0],
    [-1.0, 0.0, -1.0],
    [0.0, 1.0, 1.0],
    [0.0, -1.0, 1.0],
    [0.0, 1.0, -1.0],
    [0.0, -1.0, -1.0],
];

/// Per-octave domain offsets that decorrelate fBm octaves.
const OCTAVE_OFFSETS: [Vec3; 8] = [
    Vec3::new(0.0, 0.0, 0.0),
    Vec3::new(17.31, -4.12, 9.83),
    Vec3::new(-8.47, 21.19, -13.6),
    Vec3::new(31.9, 7.77, 3.41),
    Vec3::new(-25.2, -18.4, 27.7),
    Vec3::new(4.64, 39.1, -33.3),
    Vec3::new(45.5, -29.8, 15.2),
    Vec3::new(-37.7, 12.6, 44.9),
];

/// Seeded 3D simplex noise (Perlin's 2001 design, Gustavson's formulation).
pub struct Simplex3 {
    perm: [u8; 512],
    perm_mod12: [u8; 512],
}

impl Simplex3 {
    pub fn new(seed: u64) -> Self {
        let mut rng = StdRng::seed_from_u64(seed);
        let mut p: [u8; 256] = std::array::from_fn(|i| i as u8);
        for i in (1..256).rev() {
            let j = rng.gen_range(0..=i);
            p.swap(i, j);
        }
        let perm: [u8; 512] = std::array::from_fn(|i| p[i & 255]);
        let perm_mod12: [u8; 512] = std::array::from_fn(|i| perm[i] % 12);
        Self { perm, perm_mod12 }
    }

    /// Simplex noise in approximately `[-1, 1]`.
    pub fn noise(&self, p: Vec3) -> f32 {
        const F3: f32 = 1.0 / 3.0;
        const G3: f32 = 1.0 / 6.0;
        let s = (p.x + p.y + p.z) * F3;
        let i = (p.x + s).floor();
        let j = (p.y + s).floor();
        let k = (p.z + s).floor();
        let t = (i + j + k) * G3;
        let x0 = p.x - (i - t);
        let y0 = p.y - (j - t);
        let z0 = p.z - (k - t);

        let (i1, j1, k1, i2, j2, k2): (usize, usize, usize, usize, usize, usize) = if x0 >= y0 {
            if y0 >= z0 {
                (1, 0, 0, 1, 1, 0)
            } else if x0 >= z0 {
                (1, 0, 0, 1, 0, 1)
            } else {
                (0, 0, 1, 1, 0, 1)
            }
        } else if y0 < z0 {
            (0, 0, 1, 0, 1, 1)
        } else if x0 < z0 {
            (0, 1, 0, 0, 1, 1)
        } else {
            (0, 1, 0, 1, 1, 0)
        };

        let x1 = x0 - i1 as f32 + G3;
        let y1 = y0 - j1 as f32 + G3;
        let z1 = z0 - k1 as f32 + G3;
        let x2 = x0 - i2 as f32 + 2.0 * G3;
        let y2 = y0 - j2 as f32 + 2.0 * G3;
        let z2 = z0 - k2 as f32 + 2.0 * G3;
        let x3 = x0 - 1.0 + 3.0 * G3;
        let y3 = y0 - 1.0 + 3.0 * G3;
        let z3 = z0 - 1.0 + 3.0 * G3;

        let ii = (i as i32 & 255) as usize;
        let jj = (j as i32 & 255) as usize;
        let kk = (k as i32 & 255) as usize;
        let perm = &self.perm;
        let gi0 = self.perm_mod12[ii + perm[jj + perm[kk] as usize] as usize] as usize;
        let gi1 = self.perm_mod12[ii + i1 + perm[jj + j1 + perm[kk + k1] as usize] as usize] as usize;
        let gi2 = self.perm_mod12[ii + i2 + perm[jj + j2 + perm[kk + k2] as usize] as usize] as usize;
        let gi3 = self.perm_mod12[ii + 1 + perm[jj + 1 + perm[kk + 1] as usize] as usize] as usize;

        let corner = |g: usize, x: f32, y: f32, z: f32| -> f32 {
            let t = 0.6 - x * x - y * y - z * z;
            if t < 0.0 {
                0.0
            } else {
                let t2 = t * t;
                t2 * t2 * (GRAD3[g][0] * x + GRAD3[g][1] * y + GRAD3[g][2] * z)
            }
        };
        32.0 * (corner(gi0, x0, y0, z0)
            + corner(gi1, x1, y1, z1)
            + corner(gi2, x2, y2, z2)
            + corner(gi3, x3, y3, z3))
    }

    /// Normalised fractional Brownian motion (lacunarity 2, gain 0.5).
    pub fn fbm(&self, p: Vec3, octaves: usize) -> f32 {
        let mut sum = 0.0;
        let mut amplitude = 1.0;
        let mut frequency = 1.0;
        let mut norm = 0.0;
        for octave in 0..octaves {
            sum += amplitude * self.noise(p * frequency + OCTAVE_OFFSETS[octave % 8]);
            norm += amplitude;
            amplitude *= 0.5;
            frequency *= 2.0;
        }
        sum / norm
    }

    /// Ridged multifractal noise in `[0, 1)` (sharp crests, for mountains).
    pub fn ridged(&self, p: Vec3, octaves: usize) -> f32 {
        let mut sum = 0.0;
        let mut amplitude = 0.5;
        let mut frequency = 1.0;
        let mut weight = 1.0;
        for octave in 0..octaves {
            let n = 1.0 - self.noise(p * frequency + OCTAVE_OFFSETS[octave % 8]).abs();
            let n = n * n * weight;
            weight = n.clamp(0.0, 1.0);
            sum += n * amplitude;
            amplitude *= 0.5;
            frequency *= 2.0;
        }
        sum
    }

    /// Vector-valued fBm used for domain warping.
    pub fn warp(&self, p: Vec3, octaves: usize) -> Vec3 {
        Vec3::new(
            self.fbm(p, octaves),
            self.fbm(p + Vec3::new(31.4, 17.2, 9.7), octaves),
            self.fbm(p + Vec3::new(-11.3, 41.9, 23.1), octaves),
        )
    }
}

/// Four independent noise generators derived from one seed.
struct NoiseBank {
    a: Simplex3,
    b: Simplex3,
    c: Simplex3,
    d: Simplex3,
}

impl NoiseBank {
    fn new(seed: u64) -> Self {
        Self {
            a: Simplex3::new(seed),
            b: Simplex3::new(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15).wrapping_add(1)),
            c: Simplex3::new(seed.wrapping_mul(0xBF58_476D_1CE4_E5B9).wrapping_add(2)),
            d: Simplex3::new(seed.wrapping_mul(0x94D0_49BB_1331_11EB).wrapping_add(3)),
        }
    }
}

#[inline]
fn hash_u32(mut h: u32) -> u32 {
    h ^= h >> 16;
    h = h.wrapping_mul(0x7feb_352d);
    h ^= h >> 15;
    h = h.wrapping_mul(0x846c_a68b);
    h ^= h >> 16;
    h
}

#[inline]
fn hash_cell(x: i32, y: i32, z: i32, seed: u32) -> u32 {
    hash_u32(
        (x as u32).wrapping_mul(0x8da6_b343)
            ^ (y as u32).wrapping_mul(0xd816_3841)
            ^ (z as u32).wrapping_mul(0xcb1a_b31f)
            ^ seed.wrapping_mul(0x9e37_79b9),
    )
}

#[inline]
fn unit_f32(h: u32) -> f32 {
    (h >> 8) as f32 * (1.0 / 16_777_216.0)
}

/// One octave of the crater population (cellular placement in 3D).
#[derive(Clone, Copy)]
struct CraterLayer {
    frequency: f32,
    density: f32,
    min_radius: f32,
    max_radius: f32,
    depth: f32,
    ray_chance: f32,
    seed: u32,
}

#[derive(Clone, Copy, Default)]
struct CraterSample {
    height: f32,
    rim: f32,
    floor: f32,
    rays: f32,
}

/// Sums bowl/rim/ejecta profiles of every crater near `p` (a unit vector).
fn crater_field(p: Vec3, layers: &[CraterLayer]) -> CraterSample {
    let mut out = CraterSample::default();
    for layer in layers {
        let q = p * layer.frequency;
        let base = q.floor();
        let (bx, by, bz) = (base.x as i32, base.y as i32, base.z as i32);
        for dz in -1..=1 {
            for dy in -1..=1 {
                for dx in -1..=1 {
                    let (cx, cy, cz) = (bx + dx, by + dy, bz + dz);
                    let h0 = hash_cell(cx, cy, cz, layer.seed);
                    if unit_f32(h0) > layer.density {
                        continue;
                    }
                    let h1 = hash_u32(h0 ^ 0x68e3_1da4);
                    let h2 = hash_u32(h1 ^ 0xb529_7a4d);
                    let h3 = hash_u32(h2 ^ 0x1b56_c4e9);
                    let h4 = hash_u32(h3 ^ 0x2f9b_3a71);
                    let center = Vec3::new(
                        cx as f32 + unit_f32(h1),
                        cy as f32 + unit_f32(h2),
                        cz as f32 + unit_f32(h3),
                    );
                    let size = unit_f32(h4);
                    let radius = layer.min_radius + (layer.max_radius - layer.min_radius) * size * size;
                    let offset = q - center;
                    let d = offset.length() / radius;
                    if d > 3.0 {
                        continue;
                    }
                    let depth = layer.depth * (0.6 + 0.4 * size);
                    if d < 1.0 {
                        out.height += (d * d - 1.0) * depth;
                        out.floor += (1.0 - d * d) * 0.6;
                    }
                    let rim = (-((d - 1.0) * 5.5).powi(2)).exp();
                    out.height += rim * depth * 0.35;
                    if d > 1.0 {
                        out.height += (-(d - 1.0) * 3.0).exp() * depth * 0.08;
                    }
                    out.rim += rim;

                    let h5 = hash_u32(h4 ^ 0x7c3a_91e5);
                    if unit_f32(h5) < layer.ray_chance && d > 0.8 {
                        // Young crater: bright ejecta halo and radial rays.
                        let normal = center.normalize_or_zero();
                        let u = normal.any_orthonormal_vector();
                        let v = normal.cross(u);
                        let angle = offset.dot(v).atan2(offset.dot(u));
                        let phase = unit_f32(hash_u32(h5)) * 40.0;
                        let streaks = (angle * 9.0 + phase).sin().abs().powf(10.0)
                            + (angle * 23.0 + phase * 1.7).sin().abs().powf(14.0) * 0.6;
                        let reach = (d - 1.0).max(0.0);
                        out.rays += (-reach * 1.6).exp() * 0.7 + streaks * (-reach * 0.55).exp();
                    }
                }
            }
        }
    }
    out
}

// ===========================================================================
// Texture infrastructure
// ===========================================================================

/// Intermediate per-pixel result of a surface generator.
#[derive(Clone, Copy, Default)]
struct Texel {
    /// sRGB colour in `[0, 1]`.
    color: Vec3,
    alpha: f32,
    /// Relief used to derive the tangent-space normal map.
    height: f32,
    /// Perceptual roughness (Earth only).
    roughness: f32,
}

/// Base mip level of a generated RGBA8 texture.
pub struct TextureData {
    pub width: usize,
    pub height: usize,
    pub rgba: Vec<u8>,
}

impl TextureData {
    /// Uploads as an [`Image`] with a full CPU-generated box-filtered mip chain
    /// and trilinear + anisotropic sampling.
    fn into_image(self, format: TextureFormat, wrap_u: bool) -> Image {
        let (data, levels) = build_mip_chain(self.rgba, self.width, self.height);
        let mut image = Image {
            data,
            sampler: ImageSampler::Descriptor(ImageSamplerDescriptor {
                address_mode_u: if wrap_u {
                    ImageAddressMode::Repeat
                } else {
                    ImageAddressMode::ClampToEdge
                },
                address_mode_v: ImageAddressMode::ClampToEdge,
                mag_filter: ImageFilterMode::Linear,
                min_filter: ImageFilterMode::Linear,
                mipmap_filter: ImageFilterMode::Linear,
                anisotropy_clamp: 8,
                ..default()
            }),
            // The CPU copy is dropped once uploaded to the GPU.
            asset_usage: RenderAssetUsages::RENDER_WORLD,
            ..default()
        };
        let descriptor = &mut image.texture_descriptor;
        descriptor.size = Extent3d {
            width: self.width as u32,
            height: self.height as u32,
            depth_or_array_layers: 1,
        };
        descriptor.dimension = TextureDimension::D2;
        descriptor.format = format;
        descriptor.mip_level_count = levels;
        image
    }
}

/// Appends successively box-filtered mip levels to an RGBA8 base level.
fn build_mip_chain(base: Vec<u8>, width: usize, height: usize) -> (Vec<u8>, u32) {
    let mut data = base;
    let (mut w, mut h) = (width, height);
    let mut offset = 0;
    let mut levels = 1;
    while w > 1 || h > 1 {
        let (nw, nh) = ((w / 2).max(1), (h / 2).max(1));
        let next = {
            let src = &data[offset..offset + w * h * 4];
            let mut next = Vec::with_capacity(nw * nh * 4);
            for y in 0..nh {
                let (y0, y1) = ((y * 2).min(h - 1), (y * 2 + 1).min(h - 1));
                for x in 0..nw {
                    let (x0, x1) = ((x * 2).min(w - 1), (x * 2 + 1).min(w - 1));
                    for c in 0..4 {
                        let sum = src[(y0 * w + x0) * 4 + c] as u32
                            + src[(y0 * w + x1) * 4 + c] as u32
                            + src[(y1 * w + x0) * 4 + c] as u32
                            + src[(y1 * w + x1) * 4 + c] as u32;
                        next.push(((sum + 2) / 4) as u8);
                    }
                }
            }
            next
        };
        offset += w * h * 4;
        data.extend_from_slice(&next);
        w = nw;
        h = nh;
        levels += 1;
    }
    (data, levels)
}

/// Evaluates `f(direction, latitude, longitude)` for every texel of an
/// equirectangular map, splitting rows across all CPU cores. Sampling 3D
/// noise on the unit sphere makes the maps seamless with no pole pinching.
fn sample_sphere<F>(width: usize, height: usize, f: F) -> Vec<Texel>
where
    F: Fn(Vec3, f32, f32) -> Texel + Sync,
{
    let mut texels = vec![Texel::default(); width * height];
    let threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .max(1);
    let rows_per_chunk = height.div_ceil(threads).max(1);
    std::thread::scope(|scope| {
        for (chunk_index, chunk) in texels.chunks_mut(rows_per_chunk * width).enumerate() {
            let f = &f;
            scope.spawn(move || {
                for (i, texel) in chunk.iter_mut().enumerate() {
                    let y = chunk_index * rows_per_chunk + i / width;
                    let x = i % width;
                    let lat = FRAC_PI_2 - (y as f32 + 0.5) / height as f32 * PI;
                    let lon = (x as f32 + 0.5) / width as f32 * TAU;
                    let dir = Vec3::new(lat.cos() * lon.cos(), lat.sin(), -lat.cos() * lon.sin());
                    *texel = f(dir, lat, lon);
                }
            });
        }
    });
    texels
}

fn to_u8(v: f32) -> u8 {
    (v.clamp(0.0, 1.0) * 255.0 + 0.5) as u8
}

fn encode_color(texels: &[Texel], width: usize, height: usize, use_alpha: bool) -> TextureData {
    let rgba = texels
        .iter()
        .flat_map(|t| {
            [
                to_u8(t.color.x),
                to_u8(t.color.y),
                to_u8(t.color.z),
                if use_alpha { to_u8(t.alpha) } else { 255 },
            ]
        })
        .collect();
    TextureData { width, height, rgba }
}

/// glTF-style metallic/roughness map: G = roughness, B = metallic (0).
fn encode_roughness(texels: &[Texel], width: usize, height: usize) -> TextureData {
    let rgba = texels
        .iter()
        .flat_map(|t| [0, to_u8(t.roughness), 0, 255])
        .collect();
    TextureData { width, height, rgba }
}

/// Tangent-space normal map (tangent = east, bitangent = north) derived from
/// the height channel with central differences on the sphere.
fn encode_normal_map(texels: &[Texel], width: usize, height: usize, strength: f32) -> TextureData {
    let mut rgba = vec![0u8; width * height * 4];
    let height_at = |x: usize, y: usize| texels[y * width + x].height;
    for y in 0..height {
        let lat = FRAC_PI_2 - (y as f32 + 0.5) / height as f32 * PI;
        let dx = lat.cos().max(0.05) * TAU / width as f32;
        let dy = PI / height as f32;
        let up = y.saturating_sub(1);
        let down = (y + 1).min(height - 1);
        for x in 0..width {
            let left = (x + width - 1) % width;
            let right = (x + 1) % width;
            let d_east = (height_at(right, y) - height_at(left, y)) / (2.0 * dx);
            let d_north = (height_at(x, up) - height_at(x, down)) / ((down - up) as f32 * dy);
            let n = Vec3::new(-d_east * strength, -d_north * strength, 1.0).normalize();
            let i = (y * width + x) * 4;
            rgba[i] = to_u8(n.x * 0.5 + 0.5);
            rgba[i + 1] = to_u8(n.y * 0.5 + 0.5);
            rgba[i + 2] = to_u8(n.z * 0.5 + 0.5);
            rgba[i + 3] = 255;
        }
    }
    TextureData { width, height, rgba }
}

const fn rgb(r: f32, g: f32, b: f32) -> Vec3 {
    Vec3::new(r, g, b)
}

fn smoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
    let t = ((x - edge0) / (edge1 - edge0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn gauss(x: f32, mean: f32, width: f32) -> f32 {
    let z = (x - mean) / width;
    (-z * z).exp()
}

fn wrap_angle(x: f32) -> f32 {
    (x + PI).rem_euclid(TAU) - PI
}

/// Piecewise colour ramp with smoothed transitions between stops.
fn gradient(stops: &[(f32, Vec3)], x: f32) -> Vec3 {
    if x <= stops[0].0 {
        return stops[0].1;
    }
    for pair in stops.windows(2) {
        let (x0, c0) = pair[0];
        let (x1, c1) = pair[1];
        if x <= x1 {
            return c0.lerp(c1, smoothstep(0.0, 1.0, (x - x0) / (x1 - x0)));
        }
    }
    stops[stops.len() - 1].1
}

/// Elliptical storm on a latitude/longitude map: returns (interior weight,
/// surrounding halo weight, normalised radius, polar angle).
fn oval(
    lat_deg: f32,
    lon: f32,
    lat0: f32,
    lon0: f32,
    half_width_deg: f32,
    half_height_deg: f32,
) -> (f32, f32, f32, f32) {
    let dx = wrap_angle(lon - lon0).to_degrees() * lat0.to_radians().cos() / half_width_deg;
    let dy = (lat_deg - lat0) / half_height_deg;
    let r = (dx * dx + dy * dy).sqrt();
    (
        1.0 - smoothstep(0.82, 1.05, r),
        gauss(r, 1.28, 0.22),
        r,
        dy.atan2(dx),
    )
}

/// Unit vector for a planetocentric latitude / east longitude in degrees.
fn direction_from_lat_lon(lat_deg: f32, lon_deg: f32) -> Vec3 {
    let (lat, lon) = (lat_deg.to_radians(), lon_deg.to_radians());
    Vec3::new(lat.cos() * lon.cos(), lat.sin(), -lat.cos() * lon.sin())
}

// ===========================================================================
// Planet surfaces
// ===========================================================================

/// All textures of one body.
pub struct SurfaceSet {
    pub albedo: TextureData,
    pub normal: Option<TextureData>,
    pub roughness: Option<TextureData>,
    pub clouds: Option<TextureData>,
}

fn generate_surface(id: BodyId) -> SurfaceSet {
    match id {
        BodyId::Mercury => mercury_surface(),
        BodyId::Venus => venus_surface(),
        BodyId::Earth => earth_surface(),
        BodyId::Moon => moon_surface(),
        BodyId::Mars => mars_surface(),
        BodyId::Jupiter => jupiter_surface(),
        BodyId::Saturn => saturn_surface(),
        BodyId::Uranus => uranus_surface(),
        BodyId::Neptune => neptune_surface(),
        // The Sun is shaded entirely on the GPU by the plasma shader; a tiny
        // solid map keeps this function total.
        BodyId::Sun => solid_surface(rgb(1.0, 0.82, 0.45)),
    }
}

fn solid_surface(color: Vec3) -> SurfaceSet {
    let texels = vec![
        Texel {
            color,
            alpha: 1.0,
            height: 0.0,
            roughness: 1.0,
        };
        8
    ];
    SurfaceSet {
        albedo: encode_color(&texels, 4, 2, false),
        normal: None,
        roughness: None,
        clouds: None,
    }
}

fn rocky_set(texels: &[Texel], width: usize, height: usize, normal_strength: f32) -> SurfaceSet {
    SurfaceSet {
        albedo: encode_color(texels, width, height, false),
        normal: Some(encode_normal_map(texels, width, height, normal_strength)),
        roughness: None,
        clouds: None,
    }
}

fn mercury_surface() -> SurfaceSet {
    let n = NoiseBank::new(11);
    let layers = [
        CraterLayer {
            frequency: 3.0,
            density: 0.55,
            min_radius: 0.18,
            max_radius: 0.42,
            depth: 1.0,
            ray_chance: 0.0,
            seed: 101,
        },
        CraterLayer {
            frequency: 7.0,
            density: 0.6,
            min_radius: 0.15,
            max_radius: 0.40,
            depth: 0.55,
            ray_chance: 0.08,
            seed: 102,
        },
        CraterLayer {
            frequency: 16.0,
            density: 0.65,
            min_radius: 0.12,
            max_radius: 0.38,
            depth: 0.28,
            ray_chance: 0.05,
            seed: 103,
        },
        CraterLayer {
            frequency: 36.0,
            density: 0.7,
            min_radius: 0.10,
            max_radius: 0.35,
            depth: 0.12,
            ray_chance: 0.0,
            seed: 104,
        },
    ];
    let (w, h) = (1024, 512);
    let texels = sample_sphere(w, h, |dir, _lat, _lon| {
        let base = n.a.fbm(dir * 2.5, 5);
        let plains = smoothstep(0.05, 0.25, n.b.fbm(dir * 1.6 + Vec3::splat(3.0), 4));
        let craters = crater_field(dir, &layers);
        let crater_weight = 1.0 - plains * 0.6;
        let tone = (0.5 + base * 1.2).clamp(0.0, 1.0);
        let mut color = rgb(0.34, 0.32, 0.30).lerp(rgb(0.60, 0.57, 0.53), tone);
        color = color.lerp(rgb(0.52, 0.49, 0.45), plains * 0.4);
        color *= 1.0 + (craters.rim * 0.18 - craters.floor * 0.12) * crater_weight;
        color = color.lerp(
            rgb(0.86, 0.83, 0.79),
            (craters.rays * 0.5).clamp(0.0, 0.7) * crater_weight,
        );
        Texel {
            color,
            alpha: 1.0,
            height: craters.height * crater_weight + base * 0.6,
            roughness: 0.9,
        }
    });
    rocky_set(&texels, w, h, 0.045)
}

fn moon_surface() -> SurfaceSet {
    let n = NoiseBank::new(29);
    let layers = [
        CraterLayer {
            frequency: 2.5,
            density: 0.5,
            min_radius: 0.2,
            max_radius: 0.45,
            depth: 1.0,
            ray_chance: 0.0,
            seed: 201,
        },
        CraterLayer {
            frequency: 6.0,
            density: 0.6,
            min_radius: 0.15,
            max_radius: 0.42,
            depth: 0.6,
            ray_chance: 0.06,
            seed: 202,
        },
        CraterLayer {
            frequency: 14.0,
            density: 0.65,
            min_radius: 0.12,
            max_radius: 0.40,
            depth: 0.3,
            ray_chance: 0.05,
            seed: 203,
        },
        CraterLayer {
            frequency: 32.0,
            density: 0.7,
            min_radius: 0.10,
            max_radius: 0.36,
            depth: 0.14,
            ray_chance: 0.03,
            seed: 204,
        },
        CraterLayer {
            frequency: 70.0,
            density: 0.7,
            min_radius: 0.10,
            max_radius: 0.35,
            depth: 0.06,
            ray_chance: 0.0,
            seed: 205,
        },
    ];
    let (w, h) = (1024, 512);
    let texels = sample_sphere(w, h, |dir, _lat, _lon| {
        let warp = n.a.warp(dir * 1.4, 3) * 0.6;
        // Maria concentrate on the near side (+X faces Earth).
        let maria_field = n.b.fbm(dir * 1.5 + warp, 5) + dir.x * 0.28 - 0.04;
        let mare = smoothstep(0.10, 0.18, maria_field);
        let craters = crater_field(dir, &layers);
        let tone = n.c.fbm(dir * 6.0, 4);
        let highland = rgb(0.66, 0.65, 0.62) * (1.0 + tone * 0.12);
        let maria = rgb(0.29, 0.29, 0.30) * (1.0 + tone * 0.08);
        let crater_weight = 1.0 - mare * 0.75;
        let mut color = highland.lerp(maria, mare);
        color *= 1.0 + (craters.rim * 0.2 - craters.floor * 0.12) * crater_weight;
        color = color.lerp(rgb(0.86, 0.86, 0.84), (craters.rays * 0.55).min(0.75));
        Texel {
            color,
            alpha: 1.0,
            height: craters.height * crater_weight + tone * 0.3 - mare * 0.4,
            roughness: 0.95,
        }
    });
    rocky_set(&texels, w, h, 0.045)
}

fn mars_surface() -> SurfaceSet {
    let n = NoiseBank::new(4);
    let layers = [
        CraterLayer {
            frequency: 4.0,
            density: 0.35,
            min_radius: 0.18,
            max_radius: 0.42,
            depth: 0.6,
            ray_chance: 0.0,
            seed: 301,
        },
        CraterLayer {
            frequency: 10.0,
            density: 0.45,
            min_radius: 0.14,
            max_radius: 0.38,
            depth: 0.3,
            ray_chance: 0.0,
            seed: 302,
        },
        CraterLayer {
            frequency: 24.0,
            density: 0.5,
            min_radius: 0.12,
            max_radius: 0.35,
            depth: 0.12,
            ray_chance: 0.0,
            seed: 303,
        },
    ];
    let olympus = direction_from_lat_lon(18.65, 226.2);
    let (w, h) = (1024, 512);
    let texels = sample_sphere(w, h, |dir, lat, lon| {
        let lat_d = lat.to_degrees();
        let lon_d = lon.to_degrees();
        let warp = n.a.warp(dir * 1.6, 3) * 0.5;
        let terrain = n.b.fbm(dir * 1.3 + warp, 6);
        let dark_regions = smoothstep(0.06, 0.24, n.c.fbm(dir * 1.9 + warp * 0.8 + Vec3::splat(7.0), 5));
        let dust = n.d.fbm(dir * 9.0, 4);
        // Crustal dichotomy: older, cratered southern highlands.
        let highlands = smoothstep(0.1, -0.3, dir.y + terrain * 0.4);
        let craters = crater_field(dir, &layers);
        let crater_weight = 0.35 + 0.65 * highlands;

        let mut color = rgb(0.69, 0.36, 0.19).lerp(rgb(0.82, 0.55, 0.34), smoothstep(-0.25, 0.3, terrain));
        color = color.lerp(rgb(0.36, 0.23, 0.16), dark_regions * 0.65);
        color *= 1.0 + dust * 0.10 + (craters.rim * 0.12 - craters.floor * 0.08) * crater_weight;

        // Valles Marineris.
        let canyon_span = smoothstep(255.0, 265.0, lon_d) * smoothstep(325.0, 312.0, lon_d);
        let canyon = gauss(lat_d + 8.0 + n.a.noise(dir * 8.0) * 1.6, 0.0, 1.4) * canyon_span;
        color *= 1.0 - canyon * 0.45;

        // Olympus Mons on the Tharsis rise.
        let olympus_angle = dir.dot(olympus).clamp(-1.0, 1.0).acos().to_degrees();
        let volcano = gauss(olympus_angle, 0.0, 5.5);
        let caldera = gauss(olympus_angle, 0.0, 0.9);
        color = color.lerp(rgb(0.78, 0.52, 0.34), volcano * 0.3);

        // Polar caps (the southern one is offset and smaller in summer).
        let cap_noise = n.a.fbm(dir * 6.0, 3) * 4.0;
        let north = smoothstep(77.0, 81.0, lat_d + cap_noise);
        let south = smoothstep(74.0, 79.0, -lat_d + cap_noise);
        let caps = north.max(south);
        color = color.lerp(rgb(0.95, 0.93, 0.90), caps);

        let height = terrain * 0.5 + craters.height * crater_weight * 0.6 - canyon * 0.8 + volcano * 1.2
            - caldera * 0.5
            + highlands * 0.2;
        Texel {
            color,
            alpha: 1.0,
            height: height * (1.0 - caps * 0.7),
            roughness: 0.92,
        }
    });
    rocky_set(&texels, w, h, 0.035)
}

fn venus_surface() -> SurfaceSet {
    let n = NoiseBank::new(7);
    let (w, h) = (1024, 512);
    let texels = sample_sphere(w, h, |dir, lat, lon| {
        let warp = n.a.warp(dir * 1.8, 4) * 0.7;
        let bands =
            n.b.fbm(Vec3::new(dir.x * 1.4, dir.y * 6.5, dir.z * 1.4) + warp, 6);
        let swirl = n.c.fbm(dir * 4.0 + warp * 1.5, 5);
        // The dark "Y"/chevron pattern of the super-rotating cloud deck.
        let chevron = (lon - lat.abs() * 2.4 + bands * 2.2).sin() * 0.5 + 0.5;
        let t = (0.6 + bands * 0.9 + swirl * 0.3 + (chevron - 0.5) * 0.2).clamp(0.0, 1.0);
        let mut color = gradient(
            &[
                (0.0, rgb(0.66, 0.52, 0.30)),
                (0.35, rgb(0.85, 0.72, 0.47)),
                (0.7, rgb(0.95, 0.89, 0.71)),
                (1.0, rgb(0.99, 0.97, 0.89)),
            ],
            t,
        );
        let polar = smoothstep(55.0, 80.0, lat.abs().to_degrees());
        color = color.lerp(rgb(0.95, 0.92, 0.82), polar * 0.4);
        Texel {
            color,
            alpha: 1.0,
            height: 0.0,
            roughness: 0.85,
        }
    });
    SurfaceSet {
        albedo: encode_color(&texels, w, h, false),
        normal: None,
        roughness: None,
        clouds: None,
    }
}

const EARTH_SEA_LEVEL: f32 = 0.05;

fn earth_surface() -> SurfaceSet {
    let n = NoiseBank::new(3);
    let (w, h) = (2048, 1024);
    let texels = sample_sphere(w, h, |dir, lat, _lon| {
        let warp = n.b.warp(dir * 1.1, 3) * 0.55;
        let continents = n.a.fbm(dir * 1.35 + warp, 7);
        let elevation = continents - EARTH_SEA_LEVEL;
        let abs_lat = lat.abs().to_degrees();
        let ice_edge = n.c.fbm(dir * 5.0, 3) * 7.0;
        let detail = n.d.fbm(dir * 22.0, 3);

        if elevation < 0.0 {
            // Oceans: shallow continental shelves to deep abyssal blue.
            let depth = (-elevation / 0.32).clamp(0.0, 1.0);
            let mut color = rgb(0.07, 0.31, 0.45)
                .lerp(rgb(0.02, 0.11, 0.28), smoothstep(0.0, 0.45, depth))
                .lerp(rgb(0.01, 0.05, 0.17), smoothstep(0.45, 1.0, depth));
            color *= 1.0 + detail * 0.05;
            let sea_ice = smoothstep(76.0, 82.0, abs_lat + ice_edge);
            color = color.lerp(rgb(0.86, 0.90, 0.94), sea_ice);
            return Texel {
                color,
                alpha: 1.0,
                height: 0.0,
                roughness: 0.16 + 0.44 * sea_ice,
            };
        }

        // Climate: wet tropics, dry subtropical belts, wet mid-latitudes.
        let moisture = 0.30 * gauss(abs_lat, 0.0, 12.0) - 0.42 * gauss(abs_lat, 25.0, 9.0)
            + 0.18 * gauss(abs_lat, 52.0, 14.0)
            + n.c.fbm(dir * 2.4 + warp * 0.6, 4) * 0.8;
        // Normalised height above the coast plus ridged mountain chains.
        let land = (elevation / 0.28).clamp(0.0, 1.0);
        let ridges = n.d.ridged(dir * 6.0 + warp, 5);
        let mountains = ridges.powi(3) * smoothstep(0.08, 0.45, land);
        let height = land * 0.35 + mountains * 0.65;
        let temperature = 1.0 - abs_lat / 70.0 - mountains * 0.55;

        let desert = rgb(0.80, 0.67, 0.45);
        let steppe = rgb(0.58, 0.55, 0.33);
        let jungle = rgb(0.09, 0.27, 0.07);
        let forest = rgb(0.16, 0.31, 0.11);
        let tundra = rgb(0.43, 0.41, 0.33);
        let rock = rgb(0.42, 0.37, 0.31);
        let snow = rgb(0.94, 0.95, 0.97);

        let mut color = desert.lerp(steppe, smoothstep(-0.25, 0.02, moisture));
        let green = jungle.lerp(forest, smoothstep(0.62, 0.35, temperature));
        color = color.lerp(green, smoothstep(-0.02, 0.22, moisture));
        color = color.lerp(tundra, smoothstep(0.30, 0.12, temperature));
        color = color.lerp(rock, smoothstep(0.28, 0.5, mountains));
        let snow_cover = smoothstep(0.52, 0.72, mountains).max(smoothstep(0.08, -0.06, temperature));
        color = color.lerp(snow, snow_cover);
        color *= 1.0 + detail * 0.08;
        let ice = smoothstep(68.0, 74.0, abs_lat + ice_edge);
        color = color.lerp(snow, ice);
        Texel {
            color,
            alpha: 1.0,
            height: height * (1.0 - ice * 0.5),
            roughness: 0.85 - ice.max(snow_cover) * 0.3,
        }
    });

    // Cloud layer: domain-warped fBm, twisted around a few cyclones and
    // modulated by the large-scale circulation cells.
    let cloud_noise = NoiseBank::new(91);
    let mut rng = StdRng::seed_from_u64(1234);
    let storms: Vec<(Vec3, f32, f32)> = (0..9)
        .map(|i| {
            let tropical = i < 5;
            let hemisphere = if rng.gen_bool(0.5) { 1.0 } else { -1.0 };
            let lat = if tropical {
                rng.gen_range(10.0..24.0)
            } else {
                rng.gen_range(42.0..62.0)
            } * hemisphere;
            let lon = rng.gen_range(0.0..360.0);
            let radius = if tropical {
                rng.gen_range(0.08..0.13)
            } else {
                rng.gen_range(0.16..0.26)
            };
            let twist = hemisphere
                * if tropical {
                    rng.gen_range(4.0..6.0)
                } else {
                    rng.gen_range(2.5..3.5)
                };
            (direction_from_lat_lon(lat, lon), radius, twist)
        })
        .collect();
    let clouds = sample_sphere(w, h, |dir, lat, _lon| {
        let mut p = dir;
        for &(center, radius, twist) in &storms {
            let distance = p.dot(center).clamp(-1.0, 1.0).acos();
            if distance < radius {
                let falloff = 1.0 - distance / radius;
                p = Quat::from_axis_angle(center, twist * falloff * falloff) * p;
            }
        }
        let n = &cloud_noise;
        let warp = n.a.warp(p * 2.0, 3) * 0.6;
        let masses = n.b.fbm(p * 2.6 + warp, 5);
        let streaks =
            n.c.fbm(Vec3::new(p.x * 3.0, p.y * 9.0, p.z * 3.0) + warp * 1.5, 4);
        let abs_lat = lat.abs().to_degrees();
        let circulation = 0.14 * gauss(abs_lat, 3.0, 9.0) - 0.16 * gauss(abs_lat, 24.0, 9.0)
            + 0.12 * gauss(abs_lat, 55.0, 13.0);
        let cover = masses * 0.75 + streaks * 0.35 + circulation;
        let alpha = smoothstep(0.0, 0.32, cover) * 0.95;
        Texel {
            color: Vec3::splat(0.88 + 0.12 * smoothstep(0.1, 0.5, cover)),
            alpha,
            height: 0.0,
            roughness: 1.0,
        }
    });

    SurfaceSet {
        albedo: encode_color(&texels, w, h, false),
        normal: Some(encode_normal_map(&texels, w, h, 0.03)),
        roughness: Some(encode_roughness(&texels, w, h)),
        clouds: Some(encode_color(&clouds, w, h, true)),
    }
}

const JUPITER_BANDS: [(f32, Vec3); 19] = [
    (-90.0, rgb(0.55, 0.50, 0.45)),
    (-60.0, rgb(0.62, 0.56, 0.48)),
    (-45.0, rgb(0.78, 0.70, 0.58)),
    (-38.0, rgb(0.66, 0.52, 0.40)),
    (-30.0, rgb(0.85, 0.78, 0.66)),
    (-24.0, rgb(0.88, 0.80, 0.68)),
    (-18.0, rgb(0.62, 0.42, 0.30)),
    (-10.0, rgb(0.70, 0.52, 0.38)),
    (-6.0, rgb(0.92, 0.86, 0.74)),
    (0.0, rgb(0.95, 0.88, 0.72)),
    (6.0, rgb(0.90, 0.82, 0.68)),
    (10.0, rgb(0.68, 0.48, 0.34)),
    (18.0, rgb(0.62, 0.45, 0.33)),
    (22.0, rgb(0.90, 0.84, 0.72)),
    (28.0, rgb(0.72, 0.58, 0.45)),
    (35.0, rgb(0.86, 0.79, 0.66)),
    (42.0, rgb(0.70, 0.60, 0.50)),
    (55.0, rgb(0.68, 0.62, 0.54)),
    (90.0, rgb(0.55, 0.52, 0.48)),
];

fn jupiter_surface() -> SurfaceSet {
    let n = NoiseBank::new(5);
    let (w, h) = (2048, 1024);
    let red_spot_lon = 1.1;
    let texels = sample_sphere(w, h, |dir, lat, lon| {
        let lat_d = lat.to_degrees();
        // Sinusoidal + fBm domain warping of latitude produces the turbulent band edges.
        let warp = n.a.warp(Vec3::new(dir.x * 2.0, dir.y * 7.0, dir.z * 2.0), 4);
        let wobble =
            warp.x * 4.0 + (lon * 6.0 + warp.y * 3.0).sin() * 0.7 + (lon * 13.0 + lat * 4.0).sin() * 0.25;
        let mut color = gradient(&JUPITER_BANDS, lat_d + wobble);
        let streaks =
            n.b.fbm(Vec3::new(dir.x * 5.0, dir.y * 45.0, dir.z * 5.0) + warp * 0.8, 5);
        color *= 1.0 + streaks * 0.16;
        let eddies = n.c.fbm(dir * 14.0 + warp * 2.0, 4);
        color = color.lerp(color * 1.08 + Vec3::splat(0.03), eddies.max(0.0) * 0.5);

        // Great Red Spot with an internal anticyclonic swirl and pale collar.
        let (inside, halo, r, angle) = oval(lat_d, lon, -22.5, red_spot_lon, 13.0, 7.0);
        if inside > 0.0 {
            let swirl_angle = angle + (1.0 - r).max(0.0) * 4.0;
            let swirl = n.d.fbm(
                Vec3::new(r * swirl_angle.cos() * 3.0, r * swirl_angle.sin() * 3.0, 0.5),
                4,
            );
            let spot = rgb(0.74, 0.30, 0.17).lerp(
                rgb(0.86, 0.52, 0.36),
                (smoothstep(0.2, 1.0, r) + swirl * 0.4).clamp(0.0, 1.0),
            );
            color = color.lerp(spot, inside);
        }
        color = color.lerp(rgb(0.94, 0.90, 0.82), halo * 0.35);

        // White ovals in the South Temperate Belt.
        for oval_lon in [2.4, 3.3, 4.2] {
            let (inside, _, _, _) = oval(lat_d, lon, -34.0, oval_lon, 3.0, 2.0);
            color = color.lerp(rgb(0.96, 0.94, 0.88), inside * 0.85);
        }

        let polar = smoothstep(48.0, 68.0, lat_d.abs());
        color = color.lerp(rgb(0.56, 0.52, 0.48) * (1.0 + eddies * 0.2), polar * 0.7);
        Texel {
            color,
            alpha: 1.0,
            height: 0.0,
            roughness: 0.8,
        }
    });
    SurfaceSet {
        albedo: encode_color(&texels, w, h, false),
        normal: None,
        roughness: None,
        clouds: None,
    }
}

const SATURN_BANDS: [(f32, Vec3); 14] = [
    (-90.0, rgb(0.70, 0.66, 0.55)),
    (-60.0, rgb(0.80, 0.72, 0.55)),
    (-40.0, rgb(0.86, 0.78, 0.60)),
    (-25.0, rgb(0.90, 0.82, 0.64)),
    (-15.0, rgb(0.84, 0.74, 0.55)),
    (-5.0, rgb(0.93, 0.86, 0.68)),
    (0.0, rgb(0.95, 0.88, 0.70)),
    (8.0, rgb(0.92, 0.84, 0.64)),
    (18.0, rgb(0.85, 0.75, 0.56)),
    (30.0, rgb(0.90, 0.82, 0.63)),
    (45.0, rgb(0.82, 0.74, 0.58)),
    (60.0, rgb(0.74, 0.70, 0.60)),
    (78.0, rgb(0.60, 0.66, 0.70)),
    (90.0, rgb(0.55, 0.62, 0.68)),
];

fn saturn_surface() -> SurfaceSet {
    let n = NoiseBank::new(6);
    let (w, h) = (1024, 512);
    let texels = sample_sphere(w, h, |dir, lat, lon| {
        let lat_d = lat.to_degrees();
        let warp = n.a.warp(Vec3::new(dir.x * 1.5, dir.y * 6.0, dir.z * 1.5), 3);
        let mut color = gradient(
            &SATURN_BANDS,
            lat_d + warp.x * 2.0 + (lon * 5.0 + warp.y * 2.0).sin() * 0.3,
        );
        let streaks =
            n.b.fbm(Vec3::new(dir.x * 4.0, dir.y * 38.0, dir.z * 4.0) + warp * 0.5, 4);
        color *= 1.0 + streaks * 0.07;
        // The north polar hexagon.
        if lat_d > 68.0 {
            let colatitude = 90.0 - lat_d;
            let sector = (lon.to_degrees().rem_euclid(60.0) - 30.0).to_radians();
            let hex_radius = 12.0 / sector.cos();
            let inside = 1.0 - smoothstep(hex_radius - 0.8, hex_radius + 0.8, colatitude);
            let edge = gauss(colatitude - hex_radius, 0.0, 0.7);
            color = color.lerp(rgb(0.52, 0.58, 0.62), inside * 0.6);
            color = color.lerp(rgb(0.72, 0.70, 0.62), edge * 0.5);
        }
        Texel {
            color,
            alpha: 1.0,
            height: 0.0,
            roughness: 0.8,
        }
    });
    SurfaceSet {
        albedo: encode_color(&texels, w, h, false),
        normal: None,
        roughness: None,
        clouds: None,
    }
}

const URANUS_BANDS: [(f32, Vec3); 8] = [
    (-90.0, rgb(0.70, 0.90, 0.92)),
    (-60.0, rgb(0.66, 0.87, 0.90)),
    (-30.0, rgb(0.62, 0.84, 0.88)),
    (0.0, rgb(0.60, 0.83, 0.88)),
    (20.0, rgb(0.63, 0.85, 0.89)),
    (45.0, rgb(0.66, 0.87, 0.90)),
    (70.0, rgb(0.72, 0.91, 0.93)),
    (90.0, rgb(0.75, 0.93, 0.95)),
];

fn uranus_surface() -> SurfaceSet {
    let n = NoiseBank::new(8);
    let (w, h) = (512, 256);
    let texels = sample_sphere(w, h, |dir, lat, _lon| {
        let warp = n.a.fbm(Vec3::new(dir.x, dir.y * 5.0, dir.z), 3);
        let detail = n.b.fbm(Vec3::new(dir.x * 3.0, dir.y * 20.0, dir.z * 3.0), 3);
        let color = gradient(&URANUS_BANDS, lat.to_degrees() + warp * 3.0) * (1.0 + detail * 0.025);
        Texel {
            color,
            alpha: 1.0,
            height: 0.0,
            roughness: 0.7,
        }
    });
    SurfaceSet {
        albedo: encode_color(&texels, w, h, false),
        normal: None,
        roughness: None,
        clouds: None,
    }
}

const NEPTUNE_BANDS: [(f32, Vec3); 10] = [
    (-90.0, rgb(0.32, 0.45, 0.85)),
    (-70.0, rgb(0.24, 0.36, 0.80)),
    (-50.0, rgb(0.30, 0.45, 0.88)),
    (-30.0, rgb(0.20, 0.33, 0.78)),
    (-10.0, rgb(0.26, 0.40, 0.86)),
    (10.0, rgb(0.24, 0.38, 0.84)),
    (30.0, rgb(0.20, 0.32, 0.76)),
    (55.0, rgb(0.28, 0.42, 0.86)),
    (75.0, rgb(0.24, 0.36, 0.80)),
    (90.0, rgb(0.30, 0.42, 0.82)),
];

fn neptune_surface() -> SurfaceSet {
    let n = NoiseBank::new(9);
    let (w, h) = (1024, 512);
    let texels = sample_sphere(w, h, |dir, lat, lon| {
        let lat_d = lat.to_degrees();
        let warp = n.a.warp(Vec3::new(dir.x * 1.5, dir.y * 6.0, dir.z * 1.5), 4);
        let mut color = gradient(&NEPTUNE_BANDS, lat_d + warp.x * 5.0);
        color *= 1.0
            + n.b
                .fbm(Vec3::new(dir.x * 3.0, dir.y * 18.0, dir.z * 3.0) + warp, 4)
                * 0.08;
        // Great Dark Spot with bright companion clouds.
        let (spot, _, _, _) = oval(lat_d, lon, -20.0, 1.6, 9.0, 5.5);
        color = color.lerp(rgb(0.09, 0.15, 0.42), spot * 0.85);
        let (companion, _, _, _) = oval(lat_d, lon, -27.0, 1.75, 6.0, 1.6);
        // High-altitude methane cirrus streaks.
        let cirrus =
            n.c.fbm(Vec3::new(dir.x * 3.0, dir.y * 26.0, dir.z * 3.0) + warp * 1.2, 4);
        let streak = smoothstep(0.36, 0.52, cirrus) * (0.25 + 0.75 * gauss(lat_d.abs(), 32.0, 14.0));
        color = color.lerp(rgb(0.85, 0.90, 1.0), (streak * 0.7 + companion * 0.8).min(0.9));
        Texel {
            color,
            alpha: 1.0,
            height: 0.0,
            roughness: 0.7,
        }
    });
    SurfaceSet {
        albedo: encode_color(&texels, w, h, false),
        normal: None,
        roughness: None,
        clouds: None,
    }
}

// ===========================================================================
// Rings
// ===========================================================================

/// Saturn ring system extent (km from the planet's centre).
const SATURN_RING_INNER_KM: f32 = 66_900.0;
const SATURN_RING_OUTER_KM: f32 = 140_600.0;
/// Uranian ring system extent (km).
const URANUS_RING_INNER_KM: f32 = 41_000.0;
const URANUS_RING_OUTER_KM: f32 = 51_600.0;
const RING_TEXTURE_WIDTH: usize = 2048;
const RING_TEXTURE_HEIGHT: usize = 4;

/// Radial colour/opacity profile of Saturn's rings: D, C, B, the Cassini
/// Division, A (with the Encke and Keeler gaps) and the narrow F ring.
pub fn saturn_ring_texture() -> TextureData {
    let n = Simplex3::new(77);
    let row: Vec<[u8; 4]> = (0..RING_TEXTURE_WIDTH)
        .map(|x| {
            let r = SATURN_RING_INNER_KM
                + (SATURN_RING_OUTER_KM - SATURN_RING_INNER_KM) * (x as f32 + 0.5)
                    / RING_TEXTURE_WIDTH as f32;
            let ringlets = n.fbm(Vec3::new(r * 0.0021, 0.37, 0.61), 4);
            let fine = n.noise(Vec3::new(r * 0.021, 1.5, 2.5));
            let (color, alpha) = if r < 74_510.0 {
                (rgb(0.55, 0.52, 0.48), 0.04 + 0.03 * ringlets.abs())
            } else if r < 92_000.0 {
                let t = (r - 74_510.0) / (92_000.0 - 74_510.0);
                (
                    rgb(0.56, 0.51, 0.45) * (0.85 + 0.3 * ringlets),
                    0.16 + 0.14 * t + 0.12 * ringlets.abs(),
                )
            } else if r < 117_580.0 {
                let t = (r - 92_000.0) / (117_580.0 - 92_000.0);
                (
                    rgb(0.87, 0.79, 0.65) * (0.9 + 0.16 * ringlets + 0.05 * fine),
                    (0.72 + 0.22 * t + 0.1 * ringlets).min(0.97),
                )
            } else if r < 122_170.0 {
                (rgb(0.45, 0.42, 0.40), 0.05 + 0.05 * ringlets.abs())
            } else if r < 136_775.0 {
                let encke = 1.0 - smoothstep(110.0, 200.0, (r - 133_584.0).abs());
                let keeler = 1.0 - smoothstep(20.0, 60.0, (r - 136_506.0).abs());
                (
                    rgb(0.78, 0.72, 0.62) * (0.9 + 0.12 * ringlets + 0.04 * fine),
                    (0.55 + 0.12 * ringlets) * (1.0 - encke) * (1.0 - keeler * 0.8),
                )
            } else {
                let f_ring = gauss(r, 140_180.0, 160.0);
                (rgb(0.82, 0.78, 0.72), 0.015 + 0.45 * f_ring)
            };
            [to_u8(color.x), to_u8(color.y), to_u8(color.z), to_u8(alpha)]
        })
        .collect();
    ring_texture_from_row(&row)
}

/// The Uranian rings: thirteen narrow, dark rings dominated by epsilon.
pub fn uranus_ring_texture() -> TextureData {
    // (radius km, displayed width km, opacity)
    const RINGS: [(f32, f32, f32); 10] = [
        (41_837.0, 14.0, 0.30),
        (42_234.0, 14.0, 0.30),
        (42_571.0, 14.0, 0.30),
        (44_718.0, 20.0, 0.40),
        (45_661.0, 20.0, 0.40),
        (47_176.0, 14.0, 0.25),
        (47_627.0, 14.0, 0.35),
        (48_300.0, 18.0, 0.40),
        (50_023.0, 12.0, 0.20),
        (51_149.0, 70.0, 0.75),
    ];
    let row: Vec<[u8; 4]> = (0..RING_TEXTURE_WIDTH)
        .map(|x| {
            let r = URANUS_RING_INNER_KM
                + (URANUS_RING_OUTER_KM - URANUS_RING_INNER_KM) * (x as f32 + 0.5)
                    / RING_TEXTURE_WIDTH as f32;
            let alpha: f32 = RINGS
                .iter()
                .map(|&(radius, width, opacity)| opacity * gauss(r, radius, width * 0.5))
                .sum::<f32>()
                + 0.02;
            [to_u8(0.62), to_u8(0.65), to_u8(0.70), to_u8(alpha.min(0.9))]
        })
        .collect();
    ring_texture_from_row(&row)
}

fn ring_texture_from_row(row: &[[u8; 4]]) -> TextureData {
    let mut rgba = Vec::with_capacity(RING_TEXTURE_WIDTH * RING_TEXTURE_HEIGHT * 4);
    for _ in 0..RING_TEXTURE_HEIGHT {
        for texel in row {
            rgba.extend_from_slice(texel);
        }
    }
    TextureData {
        width: RING_TEXTURE_WIDTH,
        height: RING_TEXTURE_HEIGHT,
        rgba,
    }
}

// ===========================================================================
// Meshes
// ===========================================================================

/// UV sphere with poles on ±Y, east-increasing `u` (matching the textures)
/// and analytic tangents for normal mapping.
pub fn uv_sphere(sectors: usize, stacks: usize) -> Mesh {
    let mut positions = Vec::with_capacity((sectors + 1) * (stacks + 1));
    let mut normals = Vec::with_capacity(positions.capacity());
    let mut uvs = Vec::with_capacity(positions.capacity());
    let mut tangents = Vec::with_capacity(positions.capacity());
    for i in 0..=stacks {
        let v = i as f32 / stacks as f32;
        let lat = FRAC_PI_2 - v * PI;
        for j in 0..=sectors {
            let u = j as f32 / sectors as f32;
            let lon = u * TAU;
            let p = [lat.cos() * lon.cos(), lat.sin(), -lat.cos() * lon.sin()];
            positions.push(p);
            normals.push(p);
            uvs.push([u, v]);
            tangents.push([-lon.sin(), 0.0, -lon.cos(), 1.0]);
        }
    }
    let mut indices = Vec::with_capacity(sectors * stacks * 6);
    for i in 0..stacks {
        for j in 0..sectors {
            let k1 = (i * (sectors + 1) + j) as u32;
            let k2 = k1 + sectors as u32 + 1;
            if i != stacks - 1 {
                indices.extend_from_slice(&[k1, k2, k2 + 1]);
            }
            if i != 0 {
                indices.extend_from_slice(&[k1, k2 + 1, k1 + 1]);
            }
        }
    }
    Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
        .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, positions)
        .with_inserted_attribute(Mesh::ATTRIBUTE_NORMAL, normals)
        .with_inserted_attribute(Mesh::ATTRIBUTE_UV_0, uvs)
        .with_inserted_attribute(Mesh::ATTRIBUTE_TANGENT, tangents)
        .with_inserted_indices(Indices::U32(indices))
}

/// Flat annulus in the local XZ plane; `u` runs radially from the inner to
/// the outer edge so a 1D radial texture maps onto it.
pub fn ring_mesh(inner: f32, outer: f32, segments: usize) -> Mesh {
    let mut positions = Vec::with_capacity((segments + 1) * 2);
    let mut normals = Vec::with_capacity((segments + 1) * 2);
    let mut uvs = Vec::with_capacity((segments + 1) * 2);
    for s in 0..=segments {
        let t = s as f32 / segments as f32;
        let (sin, cos) = (t * TAU).sin_cos();
        positions.push([cos * inner, 0.0, -sin * inner]);
        positions.push([cos * outer, 0.0, -sin * outer]);
        normals.push([0.0, 1.0, 0.0]);
        normals.push([0.0, 1.0, 0.0]);
        uvs.push([0.0, t]);
        uvs.push([1.0, t]);
    }
    let mut indices = Vec::with_capacity(segments * 6);
    for s in 0..segments as u32 {
        let (i0, i1, i2, i3) = (2 * s, 2 * s + 1, 2 * s + 2, 2 * s + 3);
        indices.extend_from_slice(&[i0, i1, i3, i0, i3, i2]);
    }
    Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
        .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, positions)
        .with_inserted_attribute(Mesh::ATTRIBUTE_NORMAL, normals)
        .with_inserted_attribute(Mesh::ATTRIBUTE_UV_0, uvs)
        .with_inserted_indices(Indices::U32(indices))
}

// ===========================================================================
// Scene spawning
// ===========================================================================

const SPHERE_SECTORS: usize = 160;
const SPHERE_STACKS: usize = 80;
/// Emissive floor (fraction of albedo) that keeps night sides faintly readable.
const NIGHT_SIDE_GLOW: f32 = 0.03;

/// Marker for the starfield entity.
#[derive(Component)]
pub struct Starfield;

/// Marker for the camera-facing corona billboard.
#[derive(Component)]
pub struct SunCorona;

/// Half-size of the corona billboard in solar radii.
const CORONA_EXTENT: f32 = 4.5;

/// Atmosphere shell definition: (shell scale, colour, intensity, twilight
/// colour, twilight strength, optical density, falloff exponent).
fn atmosphere(id: BodyId) -> Option<(f32, GlowUniform)> {
    let (scale, color, intensity, twilight, twilight_strength, density, power): (
        f32,
        Vec3,
        f32,
        Vec3,
        f32,
        f32,
        f32,
    ) = match id {
        BodyId::Earth => (
            1.035,
            rgb(0.32, 0.58, 1.0),
            1.5,
            rgb(1.0, 0.45, 0.18),
            0.55,
            3.0,
            2.2,
        ),
        BodyId::Venus => (1.05, rgb(1.0, 0.88, 0.62), 1.1, rgb(1.0, 0.6, 0.3), 0.3, 3.5, 1.7),
        BodyId::Mars => (
            1.03,
            rgb(0.95, 0.62, 0.45),
            0.6,
            rgb(0.4, 0.55, 0.9),
            0.25,
            2.0,
            2.0,
        ),
        BodyId::Jupiter => (
            1.025,
            rgb(0.92, 0.82, 0.66),
            0.3,
            rgb(0.9, 0.6, 0.4),
            0.1,
            2.0,
            2.2,
        ),
        BodyId::Saturn => (
            1.025,
            rgb(0.95, 0.88, 0.66),
            0.22,
            rgb(0.9, 0.6, 0.4),
            0.1,
            2.0,
            2.2,
        ),
        BodyId::Uranus => (
            1.04,
            rgb(0.60, 0.88, 0.96),
            0.8,
            rgb(0.5, 0.8, 0.9),
            0.1,
            2.5,
            1.8,
        ),
        BodyId::Neptune => (1.04, rgb(0.40, 0.60, 1.0), 0.9, rgb(0.4, 0.6, 1.0), 0.1, 2.5, 1.8),
        _ => return None,
    };
    Some((
        scale,
        GlowUniform {
            color: color.extend(intensity),
            twilight: twilight.extend(twilight_strength),
            params: Vec4::new(1.0 / scale, density, 1.0, power),
        },
    ))
}

/// (perceptual roughness, reflectance) of each body's surface material.
fn surface_finish(id: BodyId) -> (f32, f32) {
    match id {
        BodyId::Mercury | BodyId::Moon => (0.95, 0.25),
        BodyId::Mars => (0.92, 0.3),
        BodyId::Venus => (0.85, 0.3),
        // Earth's roughness comes from its texture (shiny oceans, matte land).
        BodyId::Earth => (1.0, 0.5),
        BodyId::Jupiter | BodyId::Saturn => (0.75, 0.35),
        _ => (0.7, 0.35),
    }
}

#[allow(clippy::too_many_arguments)]
fn spawn_solar_system(
    mut commands: Commands,
    mut meshes: ResMut<Assets<Mesh>>,
    mut images: ResMut<Assets<Image>>,
    mut standard_materials: ResMut<Assets<StandardMaterial>>,
    mut sun_materials: ResMut<Assets<SunMaterial>>,
    mut glow_materials: ResMut<Assets<GlowMaterial>>,
    mut corona_materials: ResMut<Assets<CoronaMaterial>>,
    mut ring_materials: ResMut<Assets<RingMaterial>>,
    states: Res<BodyStates>,
) {
    // Planet maps are generated on background threads and applied as each
    // finishes; until then every body shows its flat catalogue colour.
    commands.insert_resource(start_texture_jobs());
    let saturn_rings = saturn_ring_texture();
    let uranus_rings = uranus_ring_texture();
    let mut body_materials = BodyMaterials::default();

    let sphere = meshes.add(uv_sphere(SPHERE_SECTORS, SPHERE_STACKS));

    for id in BodyId::ALL {
        let state = states.get(id);
        let radius = state.scene_radius;
        let mut root = commands.spawn((
            Name::new(id.name()),
            BodyPart::Root(id),
            Transform::from_translation(state.scene_position),
            Visibility::default(),
        ));

        if id == BodyId::Sun {
            let photosphere = sun_materials.add(SunMaterial {
                uniforms: SunUniform {
                    hot: Vec4::new(1.0, 0.80, 0.42, 1.0),
                    cool: Vec4::new(0.92, 0.30, 0.03, 1.0),
                    params: Vec4::new(2.8, 1.0, 1.0, 0.6),
                },
            });
            let corona = corona_materials.add(CoronaMaterial {
                uniforms: CoronaUniform {
                    color: Vec4::new(1.0, 0.58, 0.22, 1.1),
                    params: Vec4::new(CORONA_EXTENT, 0.2, 0.75, 0.1),
                },
            });
            let corona_quad = meshes.add(Rectangle::new(2.0, 2.0));
            root.with_children(|parent| {
                parent.spawn((
                    Name::new("Sun photosphere"),
                    BodyPart::Surface(id),
                    Mesh3d(sphere.clone()),
                    MeshMaterial3d(photosphere),
                    Transform::from_scale(Vec3::splat(radius)).with_rotation(state.spin),
                    NotShadowCaster,
                    NotShadowReceiver,
                ));
                parent.spawn((
                    Name::new("Solar corona"),
                    SunCorona,
                    Mesh3d(corona_quad),
                    MeshMaterial3d(corona),
                    Transform::from_scale(Vec3::splat(radius * CORONA_EXTENT)),
                    NotShadowCaster,
                    NotShadowReceiver,
                ));
            });
            continue;
        }

        let compensation = light_compensation(id);
        let (roughness, reflectance) = surface_finish(id);
        let [r, g, b] = id.data().color;
        let flat = Color::srgb(r, g, b).to_linear();
        let surface_material = standard_materials.add(StandardMaterial {
            base_color: Color::LinearRgba(LinearRgba::rgb(
                flat.red * compensation * 0.6,
                flat.green * compensation * 0.6,
                flat.blue * compensation * 0.6,
            )),
            emissive: LinearRgba::rgb(
                flat.red * NIGHT_SIDE_GLOW,
                flat.green * NIGHT_SIDE_GLOW,
                flat.blue * NIGHT_SIDE_GLOW,
            ),
            perceptual_roughness: roughness,
            metallic: 0.0,
            reflectance,
            ..default()
        });
        body_materials.surfaces.push((id, surface_material.clone()));

        // Earth's cloud shell stays fully transparent until its map arrives.
        let clouds = (id == BodyId::Earth).then(|| {
            let material = standard_materials.add(StandardMaterial {
                base_color: Color::LinearRgba(LinearRgba::new(compensation, compensation, compensation, 0.0)),
                alpha_mode: AlphaMode::Blend,
                perceptual_roughness: 1.0,
                reflectance: 0.1,
                emissive: LinearRgba::rgb(0.012, 0.012, 0.016),
                ..default()
            });
            body_materials.clouds.push((id, material.clone()));
            material
        });

        let shell =
            atmosphere(id).map(|(scale, uniforms)| (scale, glow_materials.add(GlowMaterial { uniforms })));

        let ring = match id {
            BodyId::Saturn => Some((
                SATURN_RING_INNER_KM,
                SATURN_RING_OUTER_KM,
                saturn_rings.rgba.clone(),
                RingUniform {
                    planet: state.scene_position.extend(radius),
                    tint: Vec4::new(1.0, 0.97, 0.92, 1.0),
                    params: Vec4::new(1.15, 0.5, 0.04, 0.0),
                },
            )),
            BodyId::Uranus => Some((
                URANUS_RING_INNER_KM,
                URANUS_RING_OUTER_KM,
                uranus_rings.rgba.clone(),
                RingUniform {
                    planet: state.scene_position.extend(radius),
                    tint: Vec4::new(0.9, 0.95, 1.0, 0.65),
                    params: Vec4::new(0.9, 0.35, 0.04, 0.0),
                },
            )),
            _ => None,
        }
        .map(|(inner_km, outer_km, rgba, uniforms)| {
            let km_to_radii = 1.0 / id.data().radius_km as f32;
            let mesh = meshes.add(ring_mesh(inner_km * km_to_radii, outer_km * km_to_radii, 256));
            let texture = images.add(
                TextureData {
                    width: RING_TEXTURE_WIDTH,
                    height: RING_TEXTURE_HEIGHT,
                    rgba,
                }
                .into_image(TextureFormat::Rgba8UnormSrgb, false),
            );
            (mesh, ring_materials.add(RingMaterial { uniforms, texture }))
        });

        root.with_children(|parent| {
            parent.spawn((
                Name::new(format!("{} surface", id.name())),
                BodyPart::Surface(id),
                Mesh3d(sphere.clone()),
                MeshMaterial3d(surface_material),
                Transform::from_scale(Vec3::splat(radius)).with_rotation(state.spin),
                NotShadowCaster,
                NotShadowReceiver,
            ));
            if let Some(material) = clouds {
                parent.spawn((
                    Name::new("Earth clouds"),
                    BodyPart::Clouds,
                    Mesh3d(sphere.clone()),
                    MeshMaterial3d(material),
                    Transform::from_scale(Vec3::splat(radius * 1.012)).with_rotation(states.cloud_spin),
                    NotShadowCaster,
                    NotShadowReceiver,
                ));
            }
            if let Some((scale, material)) = shell {
                parent.spawn((
                    Name::new(format!("{} atmosphere", id.name())),
                    Mesh3d(sphere.clone()),
                    MeshMaterial3d(material),
                    Transform::from_scale(Vec3::splat(radius * scale)),
                    NotShadowCaster,
                    NotShadowReceiver,
                ));
            }
            if let Some((mesh, material)) = ring {
                parent.spawn((
                    Name::new(format!("{} rings", id.name())),
                    BodyPart::Equatorial(id),
                    Mesh3d(mesh),
                    MeshMaterial3d(material),
                    Transform::from_scale(Vec3::splat(radius)).with_rotation(state.alignment),
                    NotShadowCaster,
                    NotShadowReceiver,
                ));
            }
        });
    }
    commands.insert_resource(body_materials);
}

/// Surface and cloud materials waiting for their generated textures.
#[derive(Resource, Default)]
struct BodyMaterials {
    surfaces: Vec<(BodyId, Handle<StandardMaterial>)>,
    clouds: Vec<(BodyId, Handle<StandardMaterial>)>,
}

/// GPU-ready images for one body (mip chains are built on the worker thread).
struct SurfaceImages {
    albedo: Image,
    normal: Option<Image>,
    roughness: Option<Image>,
    clouds: Option<Image>,
}

impl From<SurfaceSet> for SurfaceImages {
    fn from(set: SurfaceSet) -> Self {
        Self {
            albedo: set.albedo.into_image(TextureFormat::Rgba8UnormSrgb, true),
            normal: set
                .normal
                .map(|data| data.into_image(TextureFormat::Rgba8Unorm, true)),
            roughness: set
                .roughness
                .map(|data| data.into_image(TextureFormat::Rgba8Unorm, true)),
            clouds: set
                .clouds
                .map(|data| data.into_image(TextureFormat::Rgba8UnormSrgb, true)),
        }
    }
}

/// Background texture generation: one worker thread per body streams its
/// finished images back over a channel, so the window is live immediately.
#[derive(Resource)]
struct TextureJobs {
    receiver: Mutex<Receiver<(BodyId, SurfaceImages)>>,
    started: Instant,
}

/// Bodies in generation order (cheapest first, so most planets pop in fast).
const TEXTURE_ORDER: [BodyId; 9] = [
    BodyId::Uranus,
    BodyId::Saturn,
    BodyId::Neptune,
    BodyId::Venus,
    BodyId::Mercury,
    BodyId::Mars,
    BodyId::Moon,
    BodyId::Jupiter,
    BodyId::Earth,
];

/// Progress of the background texture generation (shown in the HUD).
#[derive(Resource, Debug, Clone, Copy)]
pub struct TextureProgress {
    pub completed: usize,
    pub total: usize,
    pub elapsed_secs: f32,
}

impl Default for TextureProgress {
    fn default() -> Self {
        Self {
            completed: 0,
            total: TEXTURE_ORDER.len(),
            elapsed_secs: 0.0,
        }
    }
}

impl TextureProgress {
    pub fn is_complete(&self) -> bool {
        self.completed >= self.total
    }
}

fn start_texture_jobs() -> TextureJobs {
    let (sender, receiver) = mpsc::channel();
    for id in TEXTURE_ORDER {
        let sender = sender.clone();
        std::thread::Builder::new()
            .name(format!("texgen-{}", id.name().to_lowercase()))
            .spawn(move || {
                let images = SurfaceImages::from(generate_surface(id));
                // The receiver is gone only if the app already quit.
                let _ = sender.send((id, images));
            })
            .expect("failed to spawn a texture generation thread");
    }
    TextureJobs {
        receiver: Mutex::new(receiver),
        started: Instant::now(),
    }
}

/// Swaps each body's flat-coloured material for its procedural maps as soon
/// as the corresponding worker finishes.
fn apply_generated_textures(
    mut commands: Commands,
    jobs: Option<Res<TextureJobs>>,
    body_materials: Option<Res<BodyMaterials>>,
    mut progress: ResMut<TextureProgress>,
    mut images: ResMut<Assets<Image>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
) {
    let (Some(jobs), Some(body_materials)) = (jobs, body_materials) else {
        return;
    };
    progress.elapsed_secs = jobs.started.elapsed().as_secs_f32();
    let receiver = jobs.receiver.lock().unwrap_or_else(PoisonError::into_inner);
    while let Ok((id, surface)) = receiver.try_recv() {
        let compensation = light_compensation(id);
        let albedo = images.add(surface.albedo);
        let normal = surface.normal.map(|image| images.add(image));
        let roughness = surface.roughness.map(|image| images.add(image));
        let clouds = surface.clouds.map(|image| images.add(image));
        let material_of = |list: &[(BodyId, Handle<StandardMaterial>)]| {
            list.iter()
                .find(|(body, _)| *body == id)
                .map(|(_, handle)| handle.clone())
        };
        if let Some(material) = material_of(&body_materials.surfaces).and_then(|h| materials.get_mut(&h)) {
            material.base_color =
                Color::LinearRgba(LinearRgba::rgb(compensation, compensation, compensation));
            material.base_color_texture = Some(albedo.clone());
            material.emissive = LinearRgba::rgb(NIGHT_SIDE_GLOW, NIGHT_SIDE_GLOW, NIGHT_SIDE_GLOW * 1.15);
            material.emissive_texture = Some(albedo);
            material.normal_map_texture = normal;
            material.metallic_roughness_texture = roughness;
        }
        if let (Some(texture), Some(material)) = (
            clouds,
            material_of(&body_materials.clouds).and_then(|h| materials.get_mut(&h)),
        ) {
            material.base_color =
                Color::LinearRgba(LinearRgba::new(compensation, compensation, compensation, 1.0));
            material.base_color_texture = Some(texture);
        }
        progress.completed += 1;
        debug!("{} textures ready after {:.2}s", id.name(), progress.elapsed_secs);
    }
    drop(receiver);
    if progress.is_complete() {
        info!(
            "Generated all procedural planet textures in {:.2}s",
            progress.elapsed_secs
        );
        commands.remove_resource::<TextureJobs>();
    }
}

/// Number of uniformly scattered field stars.
const FIELD_STARS: usize = 2_600;
/// Number of faint stars concentrated along the galactic plane.
const MILKY_WAY_STARS: usize = 3_600;
/// Radius of the (camera-centred) celestial sphere.
const STAR_DISTANCE: f32 = 5_000.0;

fn gaussian(rng: &mut StdRng) -> f32 {
    let u1: f32 = rng.gen_range(1e-6..1.0);
    let u2: f32 = rng.gen();
    (-2.0 * u1.ln()).sqrt() * (TAU * u2).cos()
}

/// Spectral tint (linear RGB) drawn from a rough apparent-brightness census.
fn spectral_tint(rng: &mut StdRng) -> Vec3 {
    let roll: f32 = rng.gen();
    let base = match roll {
        r if r < 0.12 => rgb(0.62, 0.72, 1.0), // O/B blue-white
        r if r < 0.30 => rgb(0.80, 0.86, 1.0), // A white-blue
        r if r < 0.50 => rgb(0.97, 0.96, 1.0), // F white
        r if r < 0.68 => rgb(1.0, 0.93, 0.80), // G yellow-white
        r if r < 0.90 => rgb(1.0, 0.80, 0.56), // K pale orange
        _ => rgb(1.0, 0.64, 0.40),             // M orange-red
    };
    base * rng.gen_range(0.92..1.05)
}

fn starfield_mesh() -> Mesh {
    let mut rng = StdRng::seed_from_u64(0x5747_4152);
    let total = FIELD_STARS + MILKY_WAY_STARS;
    let mut positions = Vec::with_capacity(total * 4);
    let mut corners = Vec::with_capacity(total * 4);
    let mut colors = Vec::with_capacity(total * 4);
    let mut indices = Vec::with_capacity(total * 6);

    // Galactic frame: north galactic pole and galactic centre (J2000).
    let pole = equatorial_to_scene(192.859_48, 27.128_25);
    let centre = equatorial_to_scene(266.405, -28.936_17);
    let centre = (centre - pole * centre.dot(pole)).normalize();
    let third = pole.cross(centre);

    let mut push_star = |direction: Vec3, color: Vec3, size_px: f32| {
        let base = positions.len() as u32;
        let position = (direction * STAR_DISTANCE).to_array();
        for corner in [[-1.0, -1.0], [1.0, -1.0], [1.0, 1.0], [-1.0, 1.0]] {
            positions.push(position);
            corners.push(corner);
            colors.push([color.x, color.y, color.z, size_px]);
        }
        indices.extend_from_slice(&[base, base + 1, base + 2, base, base + 2, base + 3]);
    };

    for _ in 0..FIELD_STARS {
        let z: f32 = rng.gen_range(-1.0..1.0);
        let phi: f32 = rng.gen_range(0.0..TAU);
        let r = (1.0 - z * z).sqrt();
        let direction = Vec3::new(r * phi.cos(), z, r * phi.sin());
        let magnitude: f32 = rng.gen();
        let luminance = 0.10 + 3.6 * magnitude.powf(9.0);
        let size = 1.4 + 2.8 * magnitude.powf(4.0);
        push_star(direction, spectral_tint(&mut rng) * luminance, size);
    }

    for _ in 0..MILKY_WAY_STARS {
        // Galactic longitude biased towards the bright central bulge.
        let longitude = if rng.gen_bool(0.45) {
            gaussian(&mut rng) * 0.9
        } else {
            rng.gen_range(-PI..PI)
        };
        let latitude = gaussian(&mut rng) * rng.gen_range(0.04..0.13);
        let direction = ((centre * longitude.cos() + third * longitude.sin()) * latitude.cos()
            + pole * latitude.sin())
        .normalize();
        let luminance = rng.gen_range(0.04..0.16);
        let size = rng.gen_range(1.1..1.7);
        push_star(
            direction,
            rgb(0.92, 0.90, 0.86).lerp(spectral_tint(&mut rng), 0.4) * luminance,
            size,
        );
    }

    Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
        .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, positions)
        .with_inserted_attribute(Mesh::ATTRIBUTE_UV_0, corners)
        .with_inserted_attribute(Mesh::ATTRIBUTE_COLOR, colors)
        .with_inserted_indices(Indices::U32(indices))
}

fn spawn_starfield(
    mut commands: Commands,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StarMaterial>>,
) {
    commands.spawn((
        Name::new("Starfield"),
        Starfield,
        Mesh3d(meshes.add(starfield_mesh())),
        MeshMaterial3d(materials.add(StarMaterial {
            uniforms: StarUniform {
                params: Vec4::new(1.0, 1.0, 0.0, 0.0),
            },
        })),
        Transform::default(),
        NoFrustumCulling,
        NotShadowCaster,
        NotShadowReceiver,
    ));
}

// ===========================================================================
// Per-frame visuals
// ===========================================================================

fn update_ring_uniforms(
    states: Res<BodyStates>,
    rings: Query<(&BodyPart, &MeshMaterial3d<RingMaterial>)>,
    mut materials: ResMut<Assets<RingMaterial>>,
) {
    for (part, material) in &rings {
        if let BodyPart::Equatorial(id) = *part {
            if let Some(ring) = materials.get_mut(&material.0) {
                let state = states.get(id);
                ring.uniforms.planet = state.scene_position.extend(state.scene_radius);
            }
        }
    }
}

/// Turns the corona quad to face the camera every frame.
fn face_corona_to_camera(
    camera: Query<&Transform, (With<MainCamera>, Without<SunCorona>)>,
    mut coronas: Query<&mut Transform, With<SunCorona>>,
) {
    let Ok(camera) = camera.get_single() else {
        return;
    };
    for mut transform in &mut coronas {
        transform.rotation = camera.rotation;
    }
}

/// Keeps the celestial sphere centred on the camera (no parallax).
fn follow_camera_with_starfield(
    camera: Query<&Transform, (With<MainCamera>, Without<Starfield>)>,
    mut stars: Query<&mut Transform, With<Starfield>>,
) {
    let Ok(camera) = camera.get_single() else {
        return;
    };
    for mut transform in &mut stars {
        transform.translation = camera.translation;
    }
}

fn sync_starfield_visibility(
    settings: Res<VisualSettings>,
    mut stars: Query<&mut Visibility, With<Starfield>>,
) {
    if !settings.is_changed() {
        return;
    }
    for mut visibility in &mut stars {
        *visibility = if settings.show_starfield {
            Visibility::Inherited
        } else {
            Visibility::Hidden
        };
    }
}

fn configure_gizmos(mut store: ResMut<GizmoConfigStore>) {
    let (config, _) = store.config_mut::<DefaultGizmoConfigGroup>();
    config.line_width = 1.6;
    config.line_joints = GizmoLineJoint::Round(4);
}

fn body_color(id: BodyId, alpha: f32) -> Color {
    let [r, g, b] = id.data().color;
    Color::srgba(r, g, b, alpha)
}

/// Elliptical orbit paths (the selected body's orbit is emphasised).
fn draw_orbits(
    mut gizmos: Gizmos,
    settings: Res<VisualSettings>,
    selection: Res<Selection>,
    paths: Res<OrbitPaths>,
    states: Res<BodyStates>,
    clock: Res<SimClock>,
) {
    if !settings.show_orbits {
        return;
    }
    for (id, points) in &paths.paths {
        let alpha = if selection.body == *id { 0.9 } else { 0.38 };
        gizmos.linestrip(points.iter().copied(), body_color(*id, alpha));
    }
    let earth = states.get(BodyId::Earth).scene_position;
    let alpha = if selection.body == BodyId::Moon { 0.9 } else { 0.45 };
    gizmos.linestrip(
        moon_orbit_offsets(clock.days_since_j2000(), 128)
            .into_iter()
            .map(|offset| earth + offset),
        body_color(BodyId::Moon, alpha),
    );
}

/// Spin axes (arrow = angular-momentum direction, so retrograde rotators
/// point "down") plus an equator ring that makes the tilt obvious.
fn draw_spin_axes(mut gizmos: Gizmos, settings: Res<VisualSettings>, states: Res<BodyStates>) {
    if !settings.show_axes {
        return;
    }
    for id in BodyId::ALL {
        let state = states.get(id);
        let spin_sign = id.data().sidereal_rotation_hours.signum() as f32;
        let axis = state.pole_axis * spin_sign;
        let reach = state.scene_radius * 1.75;
        let color = body_color(id, 0.95);
        gizmos.line(state.scene_position - axis * reach, state.scene_position, color);
        gizmos
            .arrow(state.scene_position, state.scene_position + axis * reach, color)
            .with_tip_length(state.scene_radius * 0.3);

        let u = axis.any_orthonormal_vector();
        let v = axis.cross(u);
        let ring_radius = state.scene_radius * 1.18;
        gizmos.linestrip(
            (0..=64).map(|k| {
                let a = k as f32 / 64.0 * TAU;
                state.scene_position + (u * a.cos() + v * a.sin()) * ring_radius
            }),
            body_color(id, 0.55),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Writes every generated texture as a PPM image for visual inspection:
    /// `SOLAR_TEXTURE_DUMP=/tmp/tex cargo test --release dump_textures -- --ignored`
    #[test]
    #[ignore]
    fn dump_textures() {
        let dir = std::env::var("SOLAR_TEXTURE_DUMP").unwrap_or_else(|_| "texture_dump".into());
        std::fs::create_dir_all(&dir).unwrap();
        let write = |name: &str, data: &TextureData, channel_alpha: bool| {
            let mut out = format!("P6\n{} {}\n255\n", data.width, data.height).into_bytes();
            for texel in data.rgba.chunks(4) {
                if channel_alpha {
                    out.extend_from_slice(&[texel[3], texel[3], texel[3]]);
                } else {
                    out.extend_from_slice(&texel[..3]);
                }
            }
            std::fs::write(format!("{dir}/{name}.ppm"), out).unwrap();
        };
        for id in TEXTURE_ORDER {
            let started = Instant::now();
            let set = generate_surface(id);
            println!("{}: {:?}", id.name(), started.elapsed());
            let name = id.name().to_lowercase();
            write(&name, &set.albedo, false);
            if let Some(normal) = &set.normal {
                write(&format!("{name}_normal"), normal, false);
            }
            if let Some(clouds) = &set.clouds {
                write(&format!("{name}_clouds"), clouds, true);
            }
            if let Some(roughness) = &set.roughness {
                write(&format!("{name}_roughness"), roughness, false);
            }
        }
        write("saturn_rings", &saturn_ring_texture(), false);
        write("saturn_rings_alpha", &saturn_ring_texture(), true);
        write("uranus_rings_alpha", &uranus_ring_texture(), true);
    }

    #[test]
    fn mip_chain_has_expected_levels() {
        let (data, levels) = build_mip_chain(vec![128; 16 * 8 * 4], 16, 8);
        assert_eq!(levels, 5);
        let expected: usize = [16 * 8, 8 * 4, 4 * 2, 2, 1].iter().sum::<usize>() * 4;
        assert_eq!(data.len(), expected);
    }

    #[test]
    fn simplex_noise_is_bounded() {
        let noise = Simplex3::new(1);
        for i in 0..10_000 {
            let p = Vec3::new(
                i as f32 * 0.137,
                i as f32 * 0.071 - 3.0,
                (i as f32 * 0.013).sin() * 9.0,
            );
            let v = noise.noise(p);
            assert!((-1.05..=1.05).contains(&v), "{v}");
        }
    }
}
