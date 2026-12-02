import {
	Vector3, Color, IcosahedronGeometry, InstancedBufferGeometry,
	Float32BufferAttribute, InstancedInterleavedBuffer, InterleavedBufferAttribute,
	Euler, Quaternion, Mesh,
} from '../engine/index.js';
import { SRGBColorSpace } from '../engine/math/index.js';
import { ShaderModule, UniformBlock, Material, commonModule } from '../engine/webgpu.js';
import { LAYERS } from '../core/SceneRenderer.js';
import { Noise2D, mulberry32 } from '../util/Noise.js';
import { sampleIslandField, sampleIslandCode, seaDistance } from '../islands/IslandGen.js';
import { ViewCull, CellSet, sectorOrder, visibleRuns, NO_RUNS, CullState } from '../engine/CellCull.js';

// RockProps — the island's boulders: fractured-rock instances scattered over the terrain
// (river stones, sculpted coastal boulders, headland and slope rocks), streamed in square
// cells round the eye and drawn as a handful of instanced layers with per-pass view
// culling (engine/CellCull.js). A coarse copy of each near layer casts its shadow in the
// far cascade. Rocks are props, not plants: nothing in this module grows, sways or fades
// with the seasons — the placement rules below are the field tuning exactly as authored
// (site tests, probabilities and instance composition), and the surface is the procedural
// fractured-rock shading (grain, strata, cracks, lichen, moss, wet band at the waterline).

const TAU = Math.PI * 2;
const MICRO_CELL = 24; // m, the scatter cell the rocks stream in
const DENSITY_KEEP = 0.75; // scatter density factor of the original field tuning (the rock roll itself is not thinned — see _generateRockCell)

const sstep = ( a, b, x ) => {

	const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) );
	return t * t * ( 3 - 2 * t );

};

function hashCell( cx, cz, salt ) {

	let h = ( Math.imul( cx | 0, 73856093 ) ^ Math.imul( cz | 0, 19349663 ) ^ Math.imul( salt | 0, 83492791 ) ) >>> 0;
	h = Math.imul( h ^ ( h >>> 15 ), 2246822507 );
	h = Math.imul( h ^ ( h >>> 13 ), 3266489909 );
	return ( h ^ ( h >>> 16 ) ) >>> 0;

}

const ROCK_RECORD = 12; // aPosScale (4), aQuat (4), aColorScale (4)

const clamp01 = ( x ) => Math.min( 1, Math.max( 0, x ) );
// Author colours in sRGB and store as physically-accurate linear RGB
const col = ( r, g, b ) => new Color().setRGB( r, g, b, SRGBColorSpace );

// Per-quality streaming radius, scatter density, rock fade distance and instance budget.
// (fadeDist is the rock material's authored fade: 0.85 of the world's 880 / 760 / 560 m
// detail radii, as tuned.)
const TIERS = {
	high: { microRadius: 145, density: 0.9, fadeDist: 640, boulder: 1400 },
	balanced: { microRadius: 135, density: 0.82, fadeDist: 580, boulder: 1200 },
	light: { microRadius: 110, density: 0.65, fadeDist: 460, boulder: 900 },
};

// Mesh builder packing (cardX, cardY, cardSize, sway) into `aDetail` (vec4f). The rock
// geometry writes zeros there (no cards, no sway); the attribute stays so the instanced
// layout matches the record stride the streaming code writes.
class RockBuilder {

	constructor() {

		this.pos = [];
		this.nor = [];
		this.uv = [];
		this.col = [];
		this.detail = []; // x: cardX, y: cardY, z: cardSize, w: sway — all zero for rock
		this.idx = [];
		this.n = 0;

	}

	v( px, py, pz, nx, ny, nz, u, w, c, sway, cx = 0, cy = 0, cs = 0 ) {

		this.pos.push( px, py, pz );
		this.nor.push( nx, ny, nz );
		this.uv.push( u, w );
		this.col.push( c.r, c.g, c.b );
		this.detail.push( cx, cy, cs, sway );
		return this.n ++;

	}

}

function createInstancedRock( builder, capacity ) {

	const geometry = new InstancedBufferGeometry();
	geometry.setAttribute( 'position', new Float32BufferAttribute( builder.pos, 3 ) );
	geometry.setAttribute( 'normal', new Float32BufferAttribute( builder.nor, 3 ) );
	geometry.setAttribute( 'uv', new Float32BufferAttribute( builder.uv, 2 ) );
	geometry.setAttribute( 'color', new Float32BufferAttribute( builder.col, 3 ) );
	geometry.setAttribute( 'aDetail', new Float32BufferAttribute( builder.detail, 4 ) );
	geometry.setIndex( builder.idx );

	const data = new Float32Array( capacity * ROCK_RECORD );
	const buffer = new InstancedInterleavedBuffer( data, ROCK_RECORD );
	geometry.setAttribute( 'aPosScale', new InterleavedBufferAttribute( buffer, 4, 0 ) );
	geometry.setAttribute( 'aQuat', new InterleavedBufferAttribute( buffer, 4, 4 ) );
	geometry.setAttribute( 'aColorScale', new InterleavedBufferAttribute( buffer, 4, 8 ) );
	geometry.instanceCount = 0;

	return { geometry, data, buffer, capacity };

}

// Fractured rock / boulder: an icosphere carved by random PLANAR CUTS (flat fracture faces,
// crisp edges, blocky joints), low-frequency lumps, a seated base, flat-ish facet shading.
// Three families by seed: weathered rounded boulder, angular blocky stone, tall split slab.
// uv.x = 3.2 marks rock for the rock shader's procedural rock surface (grain, cracks,
// lichen, moss on the up-facing facets, wet / algae band at the waterline).
export function buildBoulder( seed, isLod ) {

	const rand = mulberry32( seed );
	const b = new RockBuilder();
	const kind = seed % 3;
	const ico = new IcosahedronGeometry( 1, isLod ? 1 : 3 );
	const pos = ico.getAttribute( 'position' );
	const R = kind === 0 ? [ 1.25 + rand() * 0.4, 0.8 + rand() * 0.3, 1.05 + rand() * 0.35 ]
		: kind === 1 ? [ 1.1 + rand() * 0.3, 0.95 + rand() * 0.35, 1.0 + rand() * 0.3 ]
			: [ 0.75 + rand() * 0.2, 1.5 + rand() * 0.5, 1.0 + rand() * 0.25 ];
	const cuts = [];
	const nCuts = kind === 0 ? 7 : kind === 1 ? 11 : 9;
	for ( let i = 0; i < nCuts; i ++ ) {

		const az = rand() * Math.PI * 2;
		const el = ( rand() - 0.35 ) * ( kind === 2 ? 0.7 : 1.4 );
		const n = new Vector3( Math.cos( az ) * Math.cos( el ), Math.sin( el ), Math.sin( az ) * Math.cos( el ) ).normalize();
		const d = kind === 0 ? 0.76 + rand() * 0.16 : kind === 1 ? 0.6 + rand() * 0.2 : 0.62 + rand() * 0.22;
		cuts.push( { n, d } );

	}
	if ( kind !== 0 ) cuts.push( { n: new Vector3( ( rand() - 0.5 ) * 0.3, 1, ( rand() - 0.5 ) * 0.3 ).normalize(), d: 0.66 + rand() * 0.2 } );
	const u = seed * 0.37;
	const shape = ( x, y, z ) => {

		const p = new Vector3( x, y, z ).normalize();
		const lump = 1 + 0.1 * Math.sin( p.x * 3.1 + u ) * Math.cos( p.z * 2.7 - u * 0.7 ) + 0.06 * Math.sin( p.y * 5.3 + p.x * 4.1 + u );
		p.multiplyScalar( lump );
		for ( const c of cuts ) {

			const e = p.dot( c.n ) - c.d;
			if ( e > 0 ) p.addScaledVector( c.n, - e * 0.97 );

		}
		// seat it: a broad, slightly squashed base that sinks into the ground
		if ( p.y < - 0.3 ) p.y = - 0.3 + ( p.y + 0.3 ) * 0.35;
		return new Vector3( p.x * R[ 0 ], p.y * R[ 1 ], p.z * R[ 2 ] );

	};
	// pale, cool limestone-grey to warm granite, by seed
	const warm = rand();
	const light = col( 0.62 + warm * 0.06, 0.60 + warm * 0.03, 0.56 - warm * 0.02 );
	const dark = col( 0.30, 0.29, 0.27 );
	const count = pos.count;
	const P = [];
	for ( let i = 0; i < count; i ++ ) P.push( shape( pos.getX( i ), pos.getY( i ), pos.getZ( i ) ) );
	// smooth normals by welding coincident vertices, blended with the facet normal
	const key = ( v ) => `${ Math.round( v.x * 1e4 ) },${ Math.round( v.y * 1e4 ) },${ Math.round( v.z * 1e4 ) }`;
	const smooth = new Map();
	const faceN = [];
	for ( let i = 0; i < count; i += 3 ) {

		const e1 = new Vector3().subVectors( P[ i + 1 ], P[ i ] );
		const e2 = new Vector3().subVectors( P[ i + 2 ], P[ i ] );
		const fn = new Vector3().crossVectors( e1, e2 );
		const mid = new Vector3().add( P[ i ] ).add( P[ i + 1 ] ).add( P[ i + 2 ] );
		if ( fn.dot( mid ) < 0 ) fn.negate();
		faceN.push( fn.clone().normalize() );
		for ( let k = 0; k < 3; k ++ ) {

			const kk = key( P[ i + k ] );
			const acc = smooth.get( kk ) || new Vector3();
			acc.add( fn );
			smooth.set( kk, acc );

		}

	}
	const yMin = - 0.3 * R[ 1 ] - 0.3, yMax = R[ 1 ];
	for ( let i = 0; i < count; i += 3 ) {

		const fn = faceN[ i / 3 ];
		const base = b.n;
		for ( let k = 0; k < 3; k ++ ) {

			const p = P[ i + k ];
			const sn = smooth.get( key( p ) ).clone().normalize();
			const nn = new Vector3().copy( fn ).multiplyScalar( 0.62 ).addScaledVector( sn, 0.38 ).normalize();
			const hy = clamp01( ( p.y - yMin ) / ( yMax - yMin ) );
			// darker toward the shaded, soil-stained base; per-facet tone variation
			const facetTone = 0.86 + 0.28 * ( ( Math.sin( fn.x * 12.9 + fn.y * 78.2 + fn.z * 37.7 + u ) * 43758.5 ) % 1 + 1 ) % 1;
			const c = dark.clone().lerp( light, clamp01( 0.35 + hy * 0.75 ) ).multiplyScalar( facetTone );
			b.v( p.x, p.y - 0.18, p.z, nn.x, nn.y, nn.z, 3.2, hy, c, 0 );

		}
		b.idx.push( base, base + 1, base + 2 );

	}
	return b;

}

// How far a boulder's geometry can reach from its root, per unit of instance scale: its
// farthest vertex. (The builder's detail attribute is all zero for rock — no camera-facing
// cards and no wind sway to budget for.)
function builderReach( b ) {

	let reach = 0;
	const p = b.pos, f = b.detail;
	for ( let i = 0, j = 0; i < p.length; i += 3, j += 4 ) {

		const card = Math.hypot( f[ j ], f[ j + 1 ] ) * Math.max( f[ j + 2 ], 0 );
		const r = Math.hypot( p[ i ], p[ i + 1 ], p[ i + 2 ] ) + card + 4 * Math.max( f[ j + 3 ], 0 );
		if ( r > reach ) reach = r;

	}

	return reach;

}

const ROCK_WGSL = /* wgsl */`
fn rockQuatRotate( q: vec4f, v: vec3f ) -> vec3f {
	let t = 2.0 * cross( q.xyz, v );
	return v + q.w * t + cross( q.xyz, t );
}

fn rockHash31( p: vec3f ) -> f32 {
	var p3 = fract( p * 0.1031 );
	p3 += dot( p3, p3.zyx + 31.32 );
	return fract( ( p3.x + p3.y ) * p3.z );
}

fn rockNoise3( p: vec3f ) -> f32 {
	let i = floor( p );
	let f = fract( p );
	let u = f * f * ( 3.0 - 2.0 * f );
	let n000 = rockHash31( i );
	let n100 = rockHash31( i + vec3f( 1.0, 0.0, 0.0 ) );
	let n010 = rockHash31( i + vec3f( 0.0, 1.0, 0.0 ) );
	let n110 = rockHash31( i + vec3f( 1.0, 1.0, 0.0 ) );
	let n001 = rockHash31( i + vec3f( 0.0, 0.0, 1.0 ) );
	let n101 = rockHash31( i + vec3f( 1.0, 0.0, 1.0 ) );
	let n011 = rockHash31( i + vec3f( 0.0, 1.0, 1.0 ) );
	let n111 = rockHash31( i + vec3f( 1.0, 1.0, 1.0 ) );
	return mix( mix( mix( n000, n100, u.x ), mix( n010, n110, u.x ), u.y ), mix( mix( n001, n101, u.x ), mix( n011, n111, u.x ), u.y ), u.z );
}
`;

function createRockMaterial( { sharedModule, terrainGPU, fadeDist } ) {

	const modules = [ sharedModule ];
	if ( terrainGPU && terrainGPU.sunModulationModule ) modules.push( terrainGPU.sunModulationModule );

	const mat = new Material( {
		name: 'RockSurface',
		side: 'double',
		vertexColors: true,
		roughness: 0.72,
		alphaTest: 0,
		modules,
		uniforms: {
			fadeDist: [ 'f32', fadeDist ],
		},
		attributes: {
			aDetail: 'vec4f',
			aPosScale: 'vec4f',
			aQuat: 'vec4f',
			aColorScale: 'vec4f',
		},
		varyings: {
			vTint: 'vec3f',
			vLift: 'f32',
			vWorldY: 'f32',
			vIsBark: 'f32',
			vRockP: 'vec3f',
			vRockN: 'vec3f',
			vMossy: 'f32',
		},
		vertex: /* wgsl */`
	let root = v.aPosScale.xyz;
	let scaleY = v.aPosScale.w;
	let scaleXZ = v.aColorScale.w;
	let dist = distance( rockParams.camPos, root );
	let fade = 1.0 - smoothstep( mat.fadeDist * 0.78, mat.fadeDist, dist );
	if ( fade <= 0.002 ) {
		v.useWorld = true;
		v.worldPos = vec3f( root.x, -9999.0, root.z );
		v.worldNormal = vec3f( 0.0, 1.0, 0.0 );
		o.vTint = vec3f( 0.0 );
		o.vLift = 0.0;
		o.vWorldY = 0.0;
		o.vIsBark = 1.0;
		o.vRockP = vec3f( 0.0 );
		o.vRockN = vec3f( 0.0, 1.0, 0.0 );
		o.vMossy = 0.0;
		return;
	}

	let scale = vec3f( scaleXZ, scaleY, scaleXZ ) * fade;
	var localP = v.position * scale;
	var worldP = root + rockQuatRotate( v.aQuat, localP );
	var worldN = normalize( rockQuatRotate( v.aQuat, v.normal / max( scale, vec3f( 1e-4 ) ) ) );

	let isBark = select( 0.0, 1.0, v.uv.x > 1.5 );
	// Calibrated PBR per-instance modulation
	let barkVar = mix( vec3f( 0.84, 0.82, 0.78 ), vec3f( 1.14, 1.10, 1.05 ), clamp( dot( v.aColorScale.rgb, vec3f( 0.35, 0.50, 0.15 ) ), 0.0, 1.0 ) );
	let instMul = mix( v.aColorScale.rgb, barkVar, isBark );

	v.useWorld = true;
	v.worldPos = worldP;
	v.worldNormal = worldN;
	o.vTint = v.color.rgb * instMul;
	o.vLift = max( worldP.y - root.y, 0.0 );
	o.vWorldY = worldP.y;
	o.vIsBark = isBark;
	// rock surface inputs: object-space position (stable under the floating origin), world
	// normal, and moss amount carried by the instance tint's green excess
	o.vRockP = v.position * vec3f( scaleXZ, scaleY, scaleXZ ) + vec3f( v.aColorScale.r * 13.7, 0.0, v.aColorScale.b * 7.3 );
	o.vRockN = worldN;
	o.vMossy = smoothstep( 0.015, 0.08, v.aColorScale.g - max( v.aColorScale.r, v.aColorScale.b ) );
`,
		surface: /* wgsl */`
	var alb = in.vs.vTint;
	var rough = 0.78;
	var ao = mix( 0.58, 1.0, smoothstep( 0.0, 1.4, in.vs.vLift ) );
	s.alpha = 1.0;
	// ---- procedural fractured rock: grain, strata, cracks, lichen, moss, wet / algae band
	let P = in.vs.vRockP;
	let Nw = normalize( in.vs.vRockN );
	let n1 = rockNoise3( P * 1.6 );
	let n2 = rockNoise3( P * 4.7 + vec3f( 3.1, 1.7, 5.3 ) );
	let n3 = rockNoise3( P * 15.0 + vec3f( 7.7, 2.2, 9.1 ) );
	let n4 = rockNoise3( P * 41.0 );
	let strata = sin( P.y * 8.5 + n1 * 5.5 + P.x * 0.6 ) * 0.5 + 0.5;
	var rc = in.vs.vTint * ( 0.74 + 0.42 * n1 ) * ( 0.88 + 0.24 * n2 ) * ( 0.92 + 0.16 * n3 ) * ( 0.95 + 0.1 * n4 ) * mix( 0.9, 1.07, strata );
	let crack = ( 1.0 - smoothstep( 0.0, 0.035, abs( n2 - 0.5 ) ) ) * smoothstep( 0.3, 0.6, n1 );
	let crackF = 1.0 - smoothstep( 0.0, 0.025, abs( n3 - 0.5 ) );
	rc = rc * ( 1.0 - crack * 0.55 ) * ( 1.0 - crackF * 0.22 );
	// grey-white and ochre lichen rosettes
	let lich = smoothstep( 0.68, 0.78, n3 * 0.55 + n2 * 0.45 );
	rc = mix( rc, mix( vec3f( 0.46, 0.45, 0.40 ), vec3f( 0.42, 0.30, 0.10 ), step( 0.5, n1 ) ), lich * 0.4 );
	// moss cushions on the up-facing facets and in the cracks (mossy instances)
	let up = Nw.y + ( n1 - 0.5 ) * 0.8 + ( n3 - 0.5 ) * 0.2;
	let mossAmt = clamp( smoothstep( 0.3, 0.72, up ) * in.vs.vMossy + crack * 0.4 * in.vs.vMossy, 0.0, 1.0 ) * smoothstep( 0.2, 0.9, in.vs.vWorldY );
	let mossC = mix( vec3f( 0.03, 0.06, 0.012 ), vec3f( 0.09, 0.14, 0.03 ), n3 ) * ( 0.85 + 0.3 * n4 );
	rc = mix( rc, mossC, mossAmt * 0.9 );
	// darker wet rock + green-brown algae fringe at and below the waterline
	let wetR = 1.0 - smoothstep( -0.1, 0.55, in.vs.vWorldY );
	let algae = wetR * smoothstep( 0.35, 0.65, n2 ) * ( 1.0 - smoothstep( -0.9, -0.2, -in.vs.vWorldY - 0.9 ) );
	rc = mix( rc, rc * vec3f( 0.42, 0.44, 0.38 ), wetR );
	rc = mix( rc, vec3f( 0.035, 0.05, 0.02 ), algae * 0.6 );
	alb = rc;
	rough = mix( mix( 0.8, 0.94, n3 ) - mossAmt * 0.05, 0.28, wetR );
	ao = mix( 0.5, 1.0, smoothstep( 0.0, 0.8, in.vs.vLift ) ) * ( 1.0 - crack * 0.35 );
	s.albedo = alb;
	s.roughness = rough;
	s.translucency = vec3f( 0.0 );
	s.ao = ao;
`,
	} );
	if ( terrainGPU && terrainGPU.sunModulationModule ) {

		mat.defines.MATERIAL_SUN_MODULATION = 1;

	}
	return mat;

}

export class RockProps {

	constructor( { scene, data, terrainGPU, quality = 'balanced' } ) {

		this.scene = scene;
		this.data = data;
		this.terrainGPU = terrainGPU;
		this.tier = TIERS[ quality ] || TIERS.balanced;

		this._noiseA = new Noise2D( ( data.seed ^ 0x1f35a9c1 ) >>> 0 );
		this._noiseB = new Noise2D( ( data.seed ^ 0x7a92c4e3 ) >>> 0 );

		this.params = new UniformBlock( 'RockParams', {
			camPos: [ 'vec3f', new Vector3() ],
		}, { label: 'rocks' } );

		this.sharedModule = new ShaderModule( {
			name: 'rockShared',
			deps: [ commonModule ],
			uniforms: this.params,
			uniformName: 'rockParams',
			code: ROCK_WGSL,
		} );

		const t = this.tier;
		const rockMat = createRockMaterial( { sharedModule: this.sharedModule, terrainGPU, fadeDist: t.fadeDist } );

		this.layers = {};
		// view culling (engine/CellCull.js): how far each boulder reaches from its root, the
		// cells now in the buffers, and the frustum of every camera a pass is drawn with
		this.reach = {};
		this.cull = new ViewCull();
		this.microSet = new CellSet();
		// tailRoom: room after the layer's own instances for those of the near layer whose shadows it casts
		const addLayer = ( key, srcKey, builder, cap, mat, castShadow, set, tailRoom = 0 ) => {

			const inst = createInstancedRock( builder, cap + tailRoom );
			const mesh = new Mesh( inst.geometry, mat );
			mesh.name = 'rock ' + key;
			mesh.frustumCulled = false;
			mesh.castShadow = castShadow;
			mesh.receiveShadow = true;
			mesh.staticVelocity = true;
			mesh.visible = false;
			mesh.layers.set( LAYERS.OPAQUE );
			// Drawn before the ground, near detail before far: what stands in front fills the depth buffer first
			// and the ground behind it is rejected before it is shaded (the same picture, fewer fragments).
			mesh.renderOrder = tailRoom || /Far/.test( key ) ? - 30 : - 40;
			scene.add( mesh );
			const layer = {
				...inst, capacity: cap, room: cap + tailRoom, mesh, n: 0, w: 0, tailN: 0,
				spans: [], tailSpans: [], runs: [], cells: set, twin: null, lodOf: null,
				// instances that may be drawn unseen to save a draw call: about 2,500 triangles' worth
				gap: Math.max( 1, Math.round( 2500 / ( builder.idx.length / 3 ) ) ),
			};
			this.reach[ srcKey ] = Math.max( this.reach[ srcKey ] || 0, builderReach( builder ) );
			mesh.onBeforeRender = ( _r, _s, camera ) => { mesh.instanceRanges = this._runs( layer, camera ); };
			this.layers[ key ] = layer;
			return layer;

		};

		const U = this.microSet;

		// boulders are drawn at one level of detail; a coarse copy of each casts its shadow in the far cascade
		[ 2001, 2027, 2053 ].forEach( ( seed, i ) => {

			const cap = Math.ceil( t.boulder / 3 );
			const near = addLayer( 'boulder' + i, 'boulder' + i, buildBoulder( seed, false ), cap, rockMat, true, U );
			const far = addLayer( 'boulderLod' + i, 'boulder' + i, buildBoulder( seed, true ), 0, rockMat, false, U, cap );
			near.twin = far;
			far.lodOf = near;

		} );

		this.microCells = new Map();
		this.microQueue = [];
		this._microCX = NaN;
		this._microCZ = NaN;
		this._ox = NaN;
		this._oz = NaN;
		this._microDirty = true;
		this._tick = 0;

		this._euler = new Euler();
		this._quat = new Quaternion();
		this._color = new Color();

	}

	// Sample island ecology at virtual coordinates (vx, vz) — NOW INCLUDES SHALLOW SWAMP & INLAND WATER!
	_sampleSite( vx, vz, allowWater = false ) {

		const data = this.data;
		const desc = data.descriptorAt( vx, vz );
		if ( ! desc ) return null;
		const grid = data.gridFor( desc );
		if ( ! grid ) return null;
		const lx = vx - desc.cx, lz = vz - desc.cz;
		const edge = desc.half - Math.max( Math.abs( lx ), Math.abs( lz ) );
		if ( edge < 25 ) return null;

		const h = data.worldHeightAt( vx, vz );
		if ( ! allowWater && h < 0.14 ) return null;
		if ( allowWater && h < - 2.6 ) return null;

		const wet = sampleIslandCode( grid, grid.wet, lx, lz );
		const body = sampleIslandCode( grid, grid.body, lx, lz );
		const nav = grid.navMask ? sampleIslandCode( grid, grid.navMask, lx, lz ) : 0;
		const fresh = sampleIslandField( grid, grid.fresh, lx, lz );
		const swamp = sampleIslandField( grid, grid.swamp, lx, lz );
		const sDist = sampleIslandField( grid, seaDistance( grid ), lx, lz );

		// Reject open deep sea (body === 1 below waterline), unless rocky coastal headland boulder zone
		const inInlandWater = ( body >= 2 || ( wet && body !== 1 ) ) && h < 0.08;
		if ( ! inInlandWater && h < - 0.35 ) return null;
		if ( ! allowWater && ( ( body >= 2 && h < 0.15 ) || ( wet && h < 0.14 ) ) ) return null;

		const hX1 = data.worldHeightAt( vx + 2.5, vz ), hX0 = data.worldHeightAt( vx - 2.5, vz );
		const hZ1 = data.worldHeightAt( vx, vz + 2.5 ), hZ0 = data.worldHeightAt( vx, vz - 2.5 );
		const gx = ( hX1 - hX0 ) / 5, gz = ( hZ1 - hZ0 ) / 5;
		const slope = Math.hypot( gx, gz );
		if ( ! inInlandWater && slope > 1.08 ) return null;

		const fx = grid.flowX ? sampleIslandField( grid, grid.flowX, lx, lz ) : 0;
		const fz = grid.flowZ ? sampleIslandField( grid, grid.flowZ, lx, lz ) : 0;
		const flow = Math.hypot( fx, fz );
		const dirX = grid.dirX ? sampleIslandField( grid, grid.dirX, lx, lz ) : gx;
		const dirZ = grid.dirZ ? sampleIslandField( grid, grid.dirZ, lx, lz ) : gz;

		return { grid, lx, lz, h, gx, gz, slope, wet, body, nav, flow, fresh, swamp, seaDist: sDist, inInlandWater, dirX, dirZ };

	}

	_pushRec( list, rx, y, rz, scaleY, scaleXZ, q, r, g, b ) {

		list.push( rx, y, rz, scaleY, q.x, q.y, q.z, q.w, r, g, b, scaleXZ );

	}

	// Subtle per-instance linear tint around neutral white
	_tint( hShift, sAmt, lVal ) {

		this._color.setHSL( hShift, sAmt, lVal, SRGBColorSpace );
		return this._color;

	}

	// Scatter one 24 m cell of boulders. The candidate grid, the site tests and every rock
	// placement rule are the original field tuning: river stones in fresh shallows, sculpted
	// boulders on rocky coasts, and the slope / creek-bank / high-ground rock roll inland.
	_generateRockCell( cx, cz ) {

		const rand = mulberry32( hashCell( cx, cz, 0x5c3d ) );
		const vx0 = cx * MICRO_CELL, vz0 = cz * MICRO_CELL;
		const qDensity = this.tier.density * DENSITY_KEEP;

		let hasSite = false;
		for ( const [ ox, oz ] of [ [ 0.5, 0.5 ], [ 0.15, 0.15 ], [ 0.85, 0.15 ], [ 0.15, 0.85 ], [ 0.85, 0.85 ] ] ) {

			if ( this.data.worldHeightAt( vx0 + ox * MICRO_CELL, vz0 + oz * MICRO_CELL ) > - 2.2 ) {

				hasSite = true;
				break;

			}

		}
		if ( ! hasSite ) return { empty: true };

		const out = {
			boulder0: [], boulder1: [], boulder2: [],
		};
		let any = false;
		const STEP = 2.45;

		for ( let gz = 0; gz < MICRO_CELL - 1e-4; gz += STEP ) {

			for ( let gx = 0; gx < MICRO_CELL - 1e-4; gx += STEP ) {

				const rx = gx + rand() * STEP;
				const rz = gz + rand() * STEP;
				const vx = vx0 + rx, vz = vz0 + rz;

				const s = this._sampleSite( vx, vz, true );
				if ( ! s ) continue;

				const patch = 0.5 + 0.88 * this._noiseA.fbm( vx * 0.024 - 3.7, vz * 0.024 + 5.9, 2 );
				const micro = 0.5 + 0.88 * this._noiseB.fbm( vx * 0.055 + 1.9, vz * 0.055 - 8.2, 2 );

				// ================================================================
				// A. INLAND WATER: smooth mossy river rocks in fresh shallows
				// ================================================================
				if ( s.inInlandWater ) {

					if ( s.nav === 1 ) continue; // never clutter open navigable boat sloughs!
					const roll = rand();

					// Half-submerged river boulders (the fresh-water outcome of the shallows gate)
					if ( s.h > - 0.50 && roll < 0.06 * qDensity && s.swamp <= 0.25 && s.fresh > 0.25 ) {

						// Smooth mossy river rocks sticking out of woodland streams
						const v = ( rand() * 3 ) | 0;
						const sc = 0.45 + rand() * 0.72;
						this._euler.set( ( rand() - 0.5 ) * 0.15, rand() * TAU, ( rand() - 0.5 ) * 0.15 );
						this._quat.setFromEuler( this._euler );
						const tc = this._tint( 0.31, 0.32, 0.78 + rand() * 0.16 ); // mossy river stone
						this._pushRec( out[ 'boulder' + v ], rx, s.h + 0.08, rz, sc * 0.72, sc, this._quat, tc.r, tc.g, tc.b );
						any = true;

					}
					continue;

				}

				// ================================================================
				// B. DRY LAND, SWAMP HUMMOCKS, BEACHES & ROCKY HEADLANDS
				// ================================================================
				const isCoastalBeach = s.seaDist < 52 && s.fresh < 0.15 && s.swamp < 0.15;

				// Sculpted coastal boulders along rocky headlands & coves
				if ( isCoastalBeach && s.h < 1.35 ) {

					if ( s.h > - 0.3 && ( s.slope > 0.12 || micro > 0.86 ) && micro > 0.56 && rand() < ( 0.12 + 0.12 * sstep( 0.12, 0.4, s.slope ) ) * qDensity ) {

						const v = ( rand() * 3 ) | 0;
						const sc = 0.65 + rand() * 1.35;
						this._euler.set( ( rand() - 0.5 ) * 0.22, rand() * TAU, ( rand() - 0.5 ) * 0.22 );
						this._quat.setFromEuler( this._euler );
						const tc = this._tint( 0.11, 0.06, 0.92 + rand() * 0.16 );
						this._pushRec( out[ 'boulder' + v ], rx, s.h - 0.14, rz, sc * 0.85, sc, this._quat, tc.r, tc.g, tc.b );
						any = true;

					}
					continue;

				}

				const inSwampBank = s.swamp > 0.22 && s.h < 3.6;
				const inCreekBank = s.fresh > 0.25 && s.swamp < 0.25 && s.h < 3.2;

				// Mossy river/creek stones & rocky headland boulders
				const pBoulder = (
					( inCreekBank && s.h < 1.5 && micro > 0.56 ? 0.14 : 0 ) +
					( s.slope > 0.2 && patch > 0.5 ? 0.05 + 0.07 * sstep( 0.3, 0.8, s.slope ) : 0 ) +
					( s.h > 2.5 && s.slope > 0.12 && micro > 0.74 ? 0.035 : 0 ) +
					( s.h > 30 ? 0.03 * sstep( 30, 90, s.h ) : 0 ) +
					( inSwampBank && micro > 0.72 ? 0.045 : 0 )
				) * this.tier.density; // rock: not thinned

				const roll = rand();

				if ( roll < pBoulder ) {

					const v = ( rand() * 3 ) | 0;
					const sc = inCreekBank ? 0.42 + rand() * 0.68 : ( rand() < 0.22 ? 1.6 + rand() * 2.0 : 0.6 + rand() * 1.1 ) * ( 1 + sstep( 0.3, 0.8, s.slope ) * 0.5 );
					this._euler.set( ( rand() - 0.5 ) * 0.22, rand() * TAU, ( rand() - 0.5 ) * 0.22 );
					this._quat.setFromEuler( this._euler );
					const tc = rand() < 0.78 ? this._tint( 0.31, 0.28 + rand() * 0.1, 0.8 + rand() * 0.16 ) : this._tint( 0.12, 0.05, 0.86 + rand() * 0.18 );
					this._pushRec( out[ 'boulder' + v ], rx, s.h - 0.12 - s.slope * sc * 0.45, rz, sc * 0.82, sc, this._quat, tc.r, tc.g, tc.b );
					any = true;

				}

			}

		}

		if ( ! any ) return { empty: true };
		const packed = { empty: false };
		for ( const k in out ) packed[ k ] = out[ k ].length ? new Float32Array( out[ k ] ) : null;
		return packed;

	}

	// ---- which block of instances goes in which layer, and where in its buffer (see engine/CellCull.js)

	_resetLayers( keys ) {

		for ( const k of keys ) {

			const l = this.layers[ k ];
			l.n = 0;
			l.w = 0;
			l.tailN = 0;
			l.spans.length = 0;
			l.tailSpans.length = 0;

		}

	}

	// Pass 1, nearest cell first as it always was: a block goes to a layer while the layer has room for it.
	// Only counted here; where it lies in the buffer is decided once every block has its layer.
	_take( c, layer, src ) {

		if ( ! src || ! layer ) return true;
		const count = src.length / ROCK_RECORD;
		if ( layer.n + count > layer.capacity ) return false;
		layer.n += count;
		c.jobs.push( layer, src );
		return true;

	}

	_copy( layer, at, src, bx, bz ) {

		const dst = layer.data, base = at * ROCK_RECORD;
		dst.set( src, base );
		for ( let i = base, e = base + src.length; i < e; i += ROCK_RECORD ) {

			dst[ i ] += bx;
			dst[ i + 2 ] += bz;

		}

	}

	// The box that holds everything scattered in a cell (x, z from the cell's corner): each instance as a
	// sphere of its geometry's reach at its own scale, so no facet can lie outside it.
	_cellBounds( cell ) {

		if ( cell.bb ) return cell.bb;
		let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = - Infinity, y1 = - Infinity, z1 = - Infinity;
		for ( const k in cell ) {

			const a = cell[ k ];
			if ( ! ( a instanceof Float32Array ) ) continue;
			const reach = this.reach[ k ] || 30;
			for ( let i = 0; i < a.length; i += ROCK_RECORD ) {

				const r = reach * Math.max( a[ i + 3 ], a[ i + 11 ] ) + 0.25;
				const x = a[ i ], y = a[ i + 1 ], z = a[ i + 2 ];
				if ( x - r < x0 ) x0 = x - r;
				if ( x + r > x1 ) x1 = x + r;
				if ( y - r < y0 ) y0 = y - r;
				if ( y + r > y1 ) y1 = y + r;
				if ( z - r < z0 ) z0 = z - r;
				if ( z + r > z1 ) z1 = z + r;

			}

		}

		return ( cell.bb = [ x0, y0, z0, x1, y1, z1 ] );

	}

	// Pass 2: the blocks are written sector by sector round the eye, so what one view sees lies together in
	// every buffer. A near layer that casts shadows is copied to the end of its far twin's buffer as well:
	// those are the instances the twin draws, at its own low detail, into the far shadow cascade.
	_writeCells( list, set, cellSize, eyeX, eyeZ ) {

		const order = sectorOrder( list, eyeX, eyeZ, cellSize );
		set.begin( list.length );
		for ( const c of list ) {

			const b = this._cellBounds( c.cell );
			set.set( c.idx, c.bx + b[ 0 ], b[ 1 ], c.bz + b[ 2 ], c.bx + b[ 3 ], b[ 4 ], c.bz + b[ 5 ] );

		}

		for ( const c of order ) {

			const jobs = c.jobs;
			for ( let j = 0; j < jobs.length; j += 2 ) {

				const layer = jobs[ j ], src = jobs[ j + 1 ], count = src.length / ROCK_RECORD;
				this._copy( layer, layer.w, src, c.bx, c.bz );
				layer.spans.push( c.idx, layer.w, count );
				layer.w += count;
				const twin = layer.twin;
				if ( twin && twin.n + twin.tailN + count <= twin.room ) {

					const at = twin.n + twin.tailN;
					this._copy( twin, at, src, c.bx, c.bz );
					twin.tailSpans.push( c.idx, at, count );
					twin.tailN += count;

				}

			}

			c.jobs = null;

		}

	}

	_uploadLayer( layer ) {

		const total = layer.n + layer.tailN;
