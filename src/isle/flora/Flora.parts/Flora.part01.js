// Flora — the island's plant cover scattered over every island by environment, streamed in square cells round
// the eye, drawn through a DISTANCE LOD with per-pass view culling (engine/CellCull.js), plus GPU grass carpeting
// the open ground.
//
// Distance LOD, three bands per species, chosen PLANT BY PLANT by each plant's own distance from the eye:
//
//   near   the full 3D model (every branch, leaf card and frond)
//   mid    the simplified model (fewer segments, fewer and larger leaf cards) - from `simple` metres
//   far    a cross-plane imposter (Imposter.js): two vertical planes crossing at the trunk (+ one through the
//          canopy) showing the plant's own full model baked at load time, 2-6 triangles - from `flat` metres,
//          which is never beyond half the species' draw distance
//
// The density and the count are the same in every band - nothing is thinned to save triangles - so from where you
// stand the forest looks identical, but its far half costs almost nothing. One band hands over to the next through a
// short cross-fade: inside a hand-over a plant is sent to both bands and each is drawn through the complement of the
// other's screen-door (FloraMaterial.js), every plant a little earlier or later than its neighbours, so no ring of
// change sweeps the forest. Plants thinned out of the far haze come back one by one, growing in.
//
//   beach strand        coconut palms in groves, leaning out over the sand toward the sea; beach-grass tussocks
//                       and flowering shrubs where the sand gives way to green
//   coastal lowland     coconut groves, bananas in the clearings, shrubs, flowers in the meadows
//   rainforest          a closed broadleaf canopy (now and then a flame tree), tree ferns in the humid hollows,
//                       elephant ears, shrubs, fallen logs, mossy rocks; emergent palms
//   cloud forest        tree ferns under thinning, smaller broadleaf on the high slopes
//   rivers & lakes      reeds and cattails at the waterline, sedge banks, tree ferns, bananas, lily pads
//   wetlands / swamps   dense tangled dark-green mangroves on stilt roots, towering moss-draped bald cypress,
//                       cypress knees, dead snags, dark sedge, reeds, elephant ears, bayou lily pads —
//                       with navigable boat channels (navMask) kept open
//   estuaries           mangroves on stilt roots, roots in the water
import {
	InstancedBufferGeometry, Float32BufferAttribute, InstancedInterleavedBuffer, InterleavedBufferAttribute,
	Mesh, Euler, Quaternion,
} from '../engine/index.js';
import { G } from '../engine/webgpu.js';
import { LAYERS } from '../core/SceneRenderer.js';
import { ViewCull, CellSet, sectorOrder, visibleRuns, NO_RUNS, CullState } from '../engine/CellCull.js';
import { Noise2D } from '../util/Noise.js';
import { sampleIslandCode } from '../islands/IslandGen.js';
import * as SP from './species.js';
import { createFloraParams, createFloraModule, createPlantMaterial, createGrassMaterial } from './FloraMaterial.js';
import { bakeImposters } from './Imposter.js';

const TAU = Math.PI * 2;
const CELL = 32; // m, the square the plants stream in
const LAT = 2; // m, the environment lattice inside a cell (the window's own texel)
const LN = CELL / LAT + 3; // lattice points per side, one beyond each edge (for slopes)
const RECORD = 12; // root x y z + scaleY | quaternion | tint rgb + scaleXZ
const EMPTY = Object.freeze( { empty: true } );
// the cross-fade between two levels of detail: half its width as a share of the distance it happens at (at least
// LOD_BAND_MIN metres), how much sooner or later one plant goes through it than another (FloraMaterial.js has the
// same numbers), and how far the eye may move before the plants are routed to their levels again
export const LOD_BAND = 0.2, LOD_BAND_MIN = 2.5, LOD_JITTER = 0.08;
const LOD_STEP = 3, LOD_MARGIN = LOD_STEP + 1;

const sstep = ( a, b, x ) => {

	const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) );
	return t * t * ( 3 - 2 * t );

};
const clamp01 = ( x ) => ( x < 0 ? 0 : x > 1 ? 1 : x );

// the integer lattice hash + value noise of FloraMaterial.js' WGSL, bit for bit
export function floraHash( x, z, s ) {

	let h = ( Math.imul( x | 0, 374761393 ) + Math.imul( z | 0, 668265263 ) + Math.imul( s | 0, 1274126177 ) ) >>> 0;
	h = Math.imul( h ^ ( h >>> 13 ), 1274126177 ) >>> 0;
	h = ( h ^ ( h >>> 16 ) ) >>> 0;
	return h / 4294967296;

}
function vnoise( x, z, s ) {

	const xi = Math.floor( x ), zi = Math.floor( z );
	const fx = x - xi, fz = z - zi;
	const u = fx * fx * ( 3 - 2 * fx ), v = fz * fz * ( 3 - 2 * fz );
	const a = floraHash( xi, zi, s ), b = floraHash( xi + 1, zi, s );
	const c = floraHash( xi, zi + 1, s ), d = floraHash( xi + 1, zi + 1, s );
	return ( a + ( b - a ) * u ) * ( 1 - v ) + ( c + ( d - c ) * u ) * v;

}
function hashCell( cx, cz, salt ) {

	let h = ( Math.imul( cx | 0, 73856093 ) ^ Math.imul( cz | 0, 19349663 ) ^ Math.imul( salt | 0, 83492791 ) ) >>> 0;
	h = Math.imul( h ^ ( h >>> 15 ), 2246822507 );
	h = Math.imul( h ^ ( h >>> 13 ), 3266489909 );
	return ( h ^ ( h >>> 16 ) ) >>> 0;

}

// Per quality: draw range share, LOD transition scale, density, instance budget, per-frame scatter budget, and grass.
// impAtlas / impScale: the imposter atlas' width and the share of the full tile size baked into it.
const TIERS = {
	high: { range: 1.0, lod: 1.0, density: 1.0, cap: 1.0, budget: 3.0, impAtlas: 2048, impScale: 1.0, grass: { near: 184, far: 136, density: 1.0 } },
	balanced: { range: 0.82, lod: 0.82, density: 0.92, cap: 0.8, budget: 2.0, impAtlas: 2048, impScale: 0.85, grass: { near: 152, far: 112, density: 0.92 } },
	light: { range: 0.62, lod: 0.68, density: 0.74, cap: 0.58, budget: 1.0, impAtlas: 1024, impScale: 0.5, grass: { near: 88, far: 68, density: 0.78 } },
};

// candidate lattices: canopy plants, understory, ground dressing
const CLASS_STEP = [ 5.33, 2.67, 2.13 ];

// ------------------------------------------------------------------------------------------- the species
// far: draw distance; simple: where the full 3D model hands over to the simplified one; flat: where the simplified
// model hands over to the cross-plane imposter (metres, High tier; the far half of every range is imposters);
// impMode: the imposter's planes ('cross' two vertical, 'cross3' plus one through the canopy, 'flat' horizontal only);
// cap: instances per variant [ near (full 3D), mid (simplified), far (imposter) ];
// fit( e ): the chance a candidate of the species' lattice grows one, from the environment e.
const SPECIES = [
	// ---- canopy
	{
		key: 'broadleaf', name: 'Broadleaf', cls: 0, far: 580, simple: 35, flat: 108, impMode: 'cross3', cap: [ 360, 1200, 4200 ], shadow: true, foliage: true,
		scale: [ 0.8, 1.3 ], tilt: 0.05, sink: 0.05,
		variants: [ ( r, l ) => SP.broadleaf( r, l, 0 ), ( r, l ) => SP.broadleaf( r, l, 1 ), ( r, l ) => SP.broadleaf( r, l, 2 ), ( r, l ) => SP.broadleaf( r, l, 3 ) ],
		pick: ( e, r ) => ( r() < ( e.F < 0.35 ? 0.09 : 0.03 ) ? 3 : ( r() * 3 ) | 0 ),
		size: ( e ) => ( 0.85 + 0.3 * e.F ) * ( 1 - 0.3 * sstep( 150, 380, e.h ) ),
		fit: ( e ) => {

			if ( e.h < 1.1 || e.beach > 0.5 || e.marsh > 0.45 || e.bare > 0.62 ) return 0;
			const jungle = e.F * ( 1 - 0.8 * sstep( 0.04, 0.4, e.beach ) ) * ( 1 - 0.55 * e.coast * ( 1 - sstep( 10, 35, e.h ) ) );
			return ( 0.66 * jungle + 0.03 ) * ( 1 - 0.5 * sstep( 160, 380, e.h ) ) * ( 1 - sstep( 0.45, 0.62, e.sl ) ) * ( 1 - e.bare );

		},
	},
	{
		key: 'palm', name: 'Coconut palm', cls: 0, far: 580, simple: 37, flat: 116, impMode: 'cross3', cap: [ 240, 680, 1600 ], shadow: true, foliage: true, noCamFade: true,
		scale: [ 0.8, 1.25 ], tilt: 0.04, sink: 0.05, seaLean: true,
		variants: [ ( r, l ) => SP.palm( r, l ), ( r, l ) => SP.palm( r, l ), ( r, l ) => SP.palm( r, l ) ],
		fit: ( e ) => {

			if ( e.h < 0.4 || e.marsh > 0.35 || e.bare > 0.55 || e.sl > 0.5 ) return 0;
			const grove = e.clump( 26, 101 );
			let p;
			if ( e.beach > 0.04 ) p = ( e.beach > 0.72 ? 0.13 : 0.46 ) * ( 0.25 + grove );
			else p = 0.2 * e.coast * ( 0.3 + grove ) * ( 1 - sstep( 15, 45, e.h ) );
			return p + 0.012 + 0.05 * e.fs * ( 1 - sstep( 30, 80, e.h ) );

		},
	},
	{
		key: 'treeFern', name: 'Tree fern', cls: 0, far: 290, simple: 27, flat: 77, impMode: 'cross3', cap: [ 360, 900, 1800 ], shadow: true, foliage: true,
		scale: [ 0.8, 1.3 ], tilt: 0.08, sink: 0.05,
		variants: [ ( r, l ) => SP.treeFern( r, l ), ( r, l ) => SP.treeFern( r, l ) ],
		fit: ( e ) => {

			if ( e.h < 0.6 || e.bare > 0.6 || e.sand > 0.1 ) return 0;
			const humid = Math.max( e.fs * ( 1 - e.marsh * 0.5 ), sstep( 0.35, 0.8, e.F ) * 0.45, sstep( 80, 220, e.h ) * e.F );
			return ( e.clump( 14, 202 ) > 0.48 ? 0.34 : 0.05 ) * humid;

		},
	},
	{
		key: 'banana', name: 'Tropical banana', cls: 0, far: 260, simple: 26, flat: 72, impMode: 'cross3', cap: [ 260, 620, 1200 ], shadow: true, foliage: true,
		scale: [ 0.85, 1.3 ], tilt: 0.06, sink: 0.05,
		variants: [ ( r, l ) => SP.banana( r, l ), ( r, l ) => SP.banana( r, l ) ],
		fit: ( e ) => {

			if ( e.h < 0.8 || e.h > 110 || e.sand > 0.12 || e.marsh > 0.3 || e.bare > 0.5 ) return 0;
			const edge = sstep( 0.12, 0.42, e.F ) * ( 1 - 0.7 * sstep( 0.7, 0.95, e.F ) ) + e.fs * 0.5;
			return ( e.clump( 11, 303 ) > 0.63 ? 0.5 : 0.015 ) * edge;

		},
	},
	{
		key: 'mangrove', name: 'Mangrove', cls: 0, far: 520, simple: 35, flat: 104, impMode: 'cross3', cap: [ 420, 1150, 2800 ], shadow: true, foliage: true,
		scale: [ 0.85, 1.45 ], tilt: 0.06, sink: 0, water: true,
		variants: [ ( r, l ) => SP.mangrove( r, l, 0 ), ( r, l ) => SP.mangrove( r, l, 1 ), ( r, l ) => SP.mangrove( r, l, 2 ) ],
		pick: ( e, r ) => ( e.h < - 0.25 && r() < 0.45 ? 2 : r() < 0.42 ? 1 : 0 ),
		size: ( e ) => ( e.swamp > 0.45 ? 1.05 + 0.22 * e.clump( 22, 137 ) : 0.92 + 0.18 * e.clump( 22, 137 ) ),
		fit: ( e ) => {

			if ( e.h < - 1.15 || e.h > 1.15 || e.body === 2 ) return 0;
			if ( e.h < 0.15 && e.nav() ) return 0;
			// Abundant throughout all wetlands/swamps, backwaters, estuaries, and brackish shores
			const wetland = Math.max(
				e.body === 5 ? 0.92 : 0,
				sstep( 0.14, 0.48, e.swamp ) * 0.95,
				sstep( 0.22, 0.55, e.marsh ) * 0.85,
			);
			const brack = e.body === 6 ? 1.0 : e.coast * sstep( 0.1, 0.4, Math.max( e.swamp, e.fs ) ) * ( e.sea < 150 ? 1 : 0.45 );
			const presence = Math.max( wetland, brack );
			if ( presence <= 0.02 ) return 0;
			// Prefer dense tangled groves along swamp edges, hummocks, and shallow dark channels
			const grove = 0.65 + 0.55 * e.clump( 18, 808 );
			const depthBand = e.h < 0.45 ? 1.0 : 1.0 - sstep( 0.45, 1.15, e.h ) * 0.55;
			return Math.min( 0.82, 0.68 * presence * grove * depthBand );

		},
	},
	{
		key: 'cypress', name: 'Bald cypress', cls: 0, far: 580, simple: 40, flat: 120, impMode: 'cross3', cap: [ 280, 820, 1800 ], shadow: true, foliage: true,
		scale: [ 0.85, 1.32 ], tilt: 0.025, sink: 0, water: true,
		variants: [ ( r, l ) => SP.cypress( r, l ), ( r, l ) => SP.cypress( r, l ) ],
		fit: ( e ) => {

			if ( e.swamp < 0.34 || e.h < - 1.05 || e.h > 1.2 ) return 0;
			if ( e.h < 0.12 && e.nav() ) return 0;
			return 0.34 * ( 1 - 0.5 * e.coast ) * sstep( 0.34, 0.55, e.swamp );

		},
	},
	{
		key: 'snag', name: 'Dead snag', cls: 0, far: 420, simple: 32, flat: 96, impMode: 'cross', cap: [ 140, 320, 620 ], shadow: true, foliage: false,
		scale: [ 0.85, 1.38 ], tilt: 0.14, sink: 0.05, water: true,
		variants: [ ( r, l ) => SP.snag( r, l ), ( r, l ) => SP.snag( r, l ) ],
		fit: ( e ) => {

			let p = e.swamp > 0.28 && e.h > - 0.9 && e.h < 1.3 ? 0.095 : 0;
			if ( e.h > 1.5 && e.F > 0.55 && e.bare < 0.4 ) p += 0.005;
			if ( p > 0 && e.h < 0.12 && e.nav() ) return 0;
			return p;

		},
	},
	// ---- understory
	{
		key: 'shrub', name: 'Shrub', cls: 1, far: 160, simple: 20, flat: 56, impMode: 'cross3', cap: [ 800, 1400, 2200 ], shadow: true, foliage: true,
		scale: [ 0.8, 1.5 ], tilt: 0.05, sink: 0.05,
		variants: [ ( r, l ) => SP.shrub( r, l, 0 ) ],
		size: ( e ) => 0.8 + 0.4 * e.F,
		fit: ( e ) => {

			// never on the sand: a bush is a plant of the soil behind the beach
			if ( ! e.land || e.sand > 0.03 ) return 0;
			return ( 0.05 + 0.3 * e.F + ( e.marsh > 0.22 ? 0.2 : 0 ) ) * ( 1 - e.bare ) * ( 1 - sstep( 0.45, 0.6, e.sl ) );

		},
	},
	{
		key: 'shrubFlower', name: 'Flowering shrub', cls: 1, far: 155, simple: 20, flat: 54, impMode: 'cross3', cap: [ 480, 820, 1200 ], shadow: true, foliage: true,
		scale: [ 0.8, 1.4 ], tilt: 0.05, sink: 0.05,
		variants: [ ( r, l ) => SP.shrub( r, l, 1 ), ( r, l ) => SP.shrub( r, l, 1 ) ],
		fit: ( e ) => {

			if ( ! e.land || e.marsh > 0.25 || e.sand > 0.03 ) return 0;
			return ( 0.045 * ( 1 - e.F ) + 0.03 * e.coast * ( 1 - e.F ) ) * ( 1 - e.bare ) + 0.008;

		},
	},
	{
		key: 'elephantEar', name: 'Elephant ear', cls: 1, far: 160, simple: 20, flat: 56, impMode: 'cross3', cap: [ 720, 1200, 1900 ], shadow: true, foliage: true,
		scale: [ 0.8, 1.5 ], tilt: 0.05, sink: 0.05,
		variants: [ ( r, l ) => SP.shrub( r, l, 2 ) ],
		fit: ( e ) => {

			if ( ! e.land || e.h > 140 || e.sand > 0.03 ) return 0;
			return 0.24 * Math.max( e.fs, e.marsh * 0.9, e.F * 0.4 ) * ( 1 - e.bare );

		},
	},
	{
		key: 'sedge', name: 'Sedge', cls: 1, far: 105, simple: 16, flat: 42, impMode: 'cross', cap: [ 1400, 2200, 2800 ], shadow: false, foliage: true,
		scale: [ 0.8, 1.5 ], tilt: 0.06, sink: 0.02,
		variants: [ ( r, l ) => SP.sedge( r, l ) ],
		fit: ( e ) => {

			if ( e.h > - 0.12 && e.h < 1.4 && ( e.fs > 0.2 || e.marsh > 0.2 ) && e.body !== 1 ) return 0.48;
			if ( e.beach > 0.1 && e.beach < 0.8 && e.h > 0.45 ) return 0.12;
			return e.land ? 0.02 + 0.03 * ( 1 - e.F ) : 0;

		},
	},
	{
		key: 'reeds', name: 'Reed stand', cls: 1, far: 175, simple: 22, flat: 61, impMode: 'cross', cap: [ 780, 1300, 1900 ], shadow: true, foliage: true,
		scale: [ 0.8, 1.3 ], tilt: 0.04, sink: 0, water: true,
		variants: [ ( r, l ) => SP.reeds( r, l ) ],
		fit: ( e ) => {

			if ( e.h < - 0.7 || e.h > 0.18 ) return 0;
			if ( ! ( e.body >= 2 || e.marsh > 0.2 || e.fs > 0.35 ) ) return 0;
			if ( e.nav() ) return 0;
			return e.clump( 9, 505 ) > 0.42 ? 0.42 : 0.07;

		},
	},
	{
		key: 'knees', name: 'Cypress knees', cls: 1, far: 110, simple: 17, flat: 45, impMode: 'cross', cap: [ 360, 560, 720 ], shadow: true, foliage: false,
		scale: [ 0.8, 1.55 ], tilt: 0.05, sink: 0, water: true,
		variants: [ ( r, l ) => SP.knees( r, l ) ],
		fit: ( e ) => ( e.swamp > 0.38 && e.h > - 0.6 && e.h < 0.55 && ! e.nav() ? 0.28 : 0 ),
	},
	{
		key: 'log', name: 'Fallen log', cls: 1, far: 155, simple: 23, flat: 60, impMode: 'cross3', cap: [ 140, 260, 420 ], shadow: true, foliage: false,
		scale: [ 0.8, 1.3 ], tilt: 0.02, sink: 0.12,
		variants: [ ( r, l ) => SP.fallenLog( r, l ) ],
		fit: ( e ) => ( e.land && e.h > 0.3 ? ( ( e.F > 0.45 ? 0.012 : 0.002 ) + ( e.marsh > 0.3 ? 0.02 : 0 ) ) * ( 1 - sstep( 0.3, 0.5, e.sl ) ) : 0 ),
	},
	{
		key: 'rock', name: 'Mossy rock', cls: 1, far: 170, simple: 23, flat: 64, impMode: 'cross3', cap: [ 180, 340, 580 ], shadow: true, foliage: false,
		scale: [ 0.5, 2.4 ], tilt: 0.3, sink: 0.1,
		variants: [ ( r, l ) => SP.rock( r, l ) ],
		fit: ( e ) => ( e.land ? 0.004 + 0.035 * sstep( 0.18, 0.45, e.sl ) * ( 1 - e.bare * 0.5 ) + ( e.fs > 0.3 && e.h < 1.6 ? 0.015 : 0 ) : 0 ),
	},
	// ---- ground dressing
	{
		key: 'flowers', name: 'Wildflowers', cls: 2, far: 90, simple: 14, flat: 37, impMode: 'cross', cap: [ 680, 920, 1200 ], shadow: false, foliage: true,
		scale: [ 0.8, 1.4 ], tilt: 0.05, sink: 0.02,
		variants: [ ( r, l ) => SP.flowers( r, l, 0 ), ( r, l ) => SP.flowers( r, l, 1 ), ( r, l ) => SP.flowers( r, l, 2 ), ( r, l ) => SP.flowers( r, l, 3 ) ],
		fit: ( e ) => ( e.land && e.h > 0.9 && e.sand < 0.05 && e.marsh < 0.18 ? ( 1 - sstep( 0.3, 0.62, e.F ) ) * ( e.clump( 13, 606 ) > 0.54 ? 0.3 : 0.012 ) * ( 1 - sstep( 0.3, 0.5, e.sl ) ) : 0 ),
	},
	{
		key: 'lily', name: 'Lily pads', cls: 2, far: 145, simple: 19, flat: 51, impMode: 'flat', cap: [ 420, 680, 960 ], shadow: false, foliage: true,
		scale: [ 0.8, 1.4 ], tilt: 0, sink: 0, floats: true, water: true,
		variants: [ ( r, l ) => SP.lily( r, l ), ( r, l ) => SP.lily( r, l ) ],
		fit: ( e ) => {

			if ( e.h < - 1.7 || e.h > - 0.28 ) return 0;
			if ( ! ( e.body === 2 || e.body === 5 || e.body === 4 || e.swamp > 0.3 ) ) return 0;
			if ( e.nav() ) return 0;
			return e.clump( 15, 707 ) > 0.48 ? 0.08 : 0.007;

		},
	},
];

// The three bands of a species for a quality tier: where its full model hands over to the simplified one (simpleT),
// where that hands over to the imposter (flatT), and the distances each band can be seen from - the shader's
// cross-fade, its per-plant stagger and the eye's leeway between re-routings included.
function distanceBands( def, t ) {

	const farT = def.far * t.range;
	const simpleT = Math.min( def.simple * t.lod, farT * 0.25 );
	const flatT = Math.max( simpleT * 1.6, Math.min( def.flat * t.lod, farT * 0.5 ) );
	const w1 = Math.max( LOD_BAND_MIN, simpleT * LOD_BAND ), w2 = Math.max( LOD_BAND_MIN, flatT * LOD_BAND );
	return {
		farT, simpleT, flatT,
		out0: ( simpleT + w1 ) / ( 1 - LOD_JITTER ) + LOD_MARGIN,
		in1: ( simpleT - w1 ) / ( 1 + LOD_JITTER ) - LOD_MARGIN,
		out1: ( flatT + w2 ) / ( 1 - LOD_JITTER ) + LOD_MARGIN,
		in2: ( flatT - w2 ) / ( 1 + LOD_JITTER ) - LOD_MARGIN,
	};

}

// how far a model reaches from its root (per unit of scale), its sway included: the cell bounds the culler tests
function reachOf( b ) {

	let reach = 0;
	for ( let i = 0, j = 0; i < b.pos.length; i += 3, j += 4 ) {

		const r = Math.hypot( b.pos[ i ], b.pos[ i + 1 ], b.pos[ i + 2 ] ) + Math.abs( b.data[ j ] ) * 2.2 + Math.abs( b.data[ j + 1 ] ) * 2;
		if ( r > reach ) reach = r;

	}
	return reach + 0.3;

}

function instancedGeometry( built, room ) {

	const geometry = new InstancedBufferGeometry();
	geometry.setAttribute( 'position', new Float32BufferAttribute( built.pos, 3 ) );
	geometry.setAttribute( 'normal', new Float32BufferAttribute( built.nor, 3 ) );
	geometry.setAttribute( 'uv', new Float32BufferAttribute( built.uv, 2 ) );
	geometry.setAttribute( 'color', new Float32BufferAttribute( built.col, 3 ) );
	geometry.setAttribute( 'aData', new Float32BufferAttribute( built.data, 4 ) );
	geometry.setIndex( Array.from( built.idx ) );
	const data = new Float32Array( Math.max( 1, room ) * RECORD );
	const buffer = new InstancedInterleavedBuffer( data, RECORD );
	geometry.setAttribute( 'aPosScale', new InterleavedBufferAttribute( buffer, 4, 0 ) );
	geometry.setAttribute( 'aQuat', new InterleavedBufferAttribute( buffer, 4, 4 ) );
	geometry.setAttribute( 'aColorScale', new InterleavedBufferAttribute( buffer, 4, 8 ) );
	geometry.instanceCount = 0;
	return { geometry, data, buffer };

}

export class Flora {

	constructor( { scene, data, terrainGPU, quality = 'balanced', exclude = [] } ) {

		this.scene = scene;
		this.data = data;
		this.tier = TIERS[ quality ] || TIERS.balanced;
		this.exclude = exclude; // [ { x, z, r } ] virtual: keep the spawn clear
		this.params = createFloraParams();
		this._forestN = new Noise2D( ( data.seed ^ 0x2f10ae55 ) >>> 0 );

		const t = this.tier;
		this.cull = new ViewCull();
		this.cellSet = new CellSet();
		this.layers = {}; // key -> [ near (full 3D), mid (simplified), far (cross-plane imposter) ]
		this.layerList = [];
		this.species = [];
		this.byClass = [ [], [], [] ];
		this.maxRadius = 0;
		// 1. the models: every variant's full-detail and simplified mesh, and its imposter baked from the full one
		const models = [];
		for ( const def of SPECIES ) {

			const sp = { ...def, i: this.species.length, keys: [], lean: [] };
			Object.assign( sp, distanceBands( def, t ) );
			this.maxRadius = Math.max( this.maxRadius, sp.farT );
			def.variants.forEach( ( gen, v ) => {

				const seed = 1000 + sp.i * 97 + v * 13;
				const g0 = gen( SP.mulberry32( seed ), 0 );
				const g1 = gen( SP.mulberry32( seed ), 1 );
				sp.lean.push( g0.lean ?? 0 );
				const key = sp.key + v;
				models.push( { key, sp, b0: g0.build(), b1: g1.build() } );
				sp.keys.push( key );

			} );
			this.species.push( sp );
			this.byClass[ def.cls ].push( sp );

		}
		const baked = bakeImposters(
			models.map( ( m ) => ( { key: m.key, built: m.b0, mode: m.sp.impMode, big: m.sp.cls === 0 } ) ),
			{ maxSize: t.impAtlas, scale: t.impScale },
		);
		this.imposters = baked;
		// 2. the one plant material (it samples the leaf atlas and the imposter atlases)
		this.module = createFloraModule( this.params, baked );
		this.material = createPlantMaterial( this.module, terrainGPU );
		// 3. one instanced layer per variant and band
		for ( const m of models ) {

			const sp = m.sp, def = sp, b2 = baked.geoms[ m.key ];
			const nearCap = Math.ceil( def.cap[ 0 ] * t.cap * 1.25 );
			const midCap = Math.ceil( def.cap[ 1 ] * t.cap * 1.3 );
			// imposters cost a few triangles each: room for every plant of the far half, never a dropped one
			const farCap = Math.ceil( def.cap[ 2 ] * t.cap * 1.8 );
			// only canopy trees cast far-cascade shadows (their near / mid plants copied into the imposter layer)
			const farShadow = sp.shadow && sp.cls === 0;
			const near = this._layer( m.key + ' near', m.b0, nearCap, 0, sp, 0 );
			const mid = this._layer( m.key + ' mid', m.b1, midCap, 0, sp, 1 );
			const far = this._layer( m.key + ' imposter', b2, farCap, farShadow ? nearCap + midCap : 0, sp, 2 );
			near.twin = farShadow ? far : null;
			mid.twin = farShadow ? far : null;
			far.lodOf = near;
			near.reach = mid.reach = far.reach = Math.max( reachOf( m.b0 ), reachOf( m.b1 ), reachOf( b2 ) );
			this.layers[ m.key ] = [ near, mid, far ];

		}
		this.speciesOf = {};
		for ( const sp of this.species ) for ( const k of sp.keys ) this.speciesOf[ k ] = sp;

		this.cells = new Map();
		this.queue = [];
		this._ccx = NaN;
		this._ccz = NaN;
		this._ox = NaN;
		this._oz = NaN;
		this._dirty = true;
		this._sinceRebuild = 0;
		this._rvx = NaN;
		this._rvz = NaN;
		this._scratch = new Float32Array( 1 << 16 );
		this._scratchAt = 0;
		this.planted = 0;

		// environment lattice scratch
		const n = LN * LN;
		this._L = { h: new Float32Array( n ), wet: new Uint8Array( n ), swamp: new Float32Array( n ), fresh: new Float32Array( n ), body: new Uint8Array( n ), sea: new Float32Array( n ) };
		const m = ( CELL / LAT + 1 ) ** 2;
		this._D = { sl: new Float32Array( m ), beach: new Float32Array( m ), bare: new Float32Array( m ), coast: new Float32Array( m ), marsh: new Float32Array( m ), fs: new Float32Array( m ), F: new Float32Array( m ), sand: new Float32Array( m ), dsx: new Float32Array( m ), dsz: new Float32Array( m ) };
		this._ws = { h: 0, wet: 0, swamp: 0, fresh: 0, body: 1, level: 0, seaDist: 0 };
		this._w = new Float32Array( this.species.length );
		this._euler = new Euler();
		this._quat = new Quaternion();
		this._grid = null;
		this._desc = null;
		const self = this;
		this._e = {
			h: 0, sl: 0, beach: 0, bare: 0, coast: 0, sea: 0, fresh: 0, swamp: 0, marsh: 0, fs: 0, body: 0, wet: 0, F: 0,
			dsx: 0, dsz: 0, vx: 0, vz: 0, land: false, _nav: - 1,
			clump( scale, salt ) { return vnoise( this.vx / scale, this.vz / scale, salt ); },
			nav() { if ( this._nav < 0 ) this._nav = self._navAt( this.vx, this.vz ); return this._nav === 1; },
		};

		this.grass = new FloraGrass( { scene, module: this.module, terrainGPU, tier: this.tier, params: this.params } );

	}

	_layer( name, built, cap, tailRoom, sp, tier ) {

		const inst = instancedGeometry( built, cap + tailRoom );
		const mesh = new Mesh( inst.geometry, this.material );
		mesh.name = 'flora ' + name;
		mesh.frustumCulled = false;
		mesh.castShadow = sp.shadow && ( tier < 2 || sp.cls === 0 );
		mesh.receiveShadow = true;
		mesh.staticVelocity = true;
		mesh.visible = false;
		mesh.layers.set( LAYERS.OPAQUE );
		// drawn before the ground (renderOrder 10), near -> mid -> imposters so closer vegetation fills depth first
		mesh.renderOrder = tier === 0 ? - 36 : tier === 1 ? - 30 : - 24;
		// drawParams: [ fadeFar, noCamFade (1 for palms), where this level fades in (0: it is the nearest),
		//               where it fades out (1e6: it is the farthest), the band's share, the level, the far thinning ]
		mesh.drawParams = [
			sp.farT, sp.noCamFade ? 1 : 0, tier === 0 ? 0 : tier === 1 ? sp.simpleT : sp.flatT,
			tier === 0 ? sp.simpleT : tier === 1 ? sp.flatT : 1e6, LOD_BAND, tier, sp.cls === 0 ? 0.45 : 0.65,
		];
		this.scene.add( mesh );
		const layer = {
			...inst, mesh, capacity: cap, room: cap + tailRoom, n: 0, w: 0, tailN: 0,
			spans: [], tailSpans: [], shadowSpans: null, runs: [], twin: null, lodOf: null,
			tier, cls: sp.cls, isFar: tier === 2, shadow: sp.shadow, reach: 1,
			gap: Math.max( 1, Math.round( 2500 / Math.max( 1, built.idx.length / 3 ) ) ),
		};
		mesh.onBeforeRender = ( _r, _s, camera ) => { mesh.instanceRanges = this._runs( layer, camera ); };
		this.layerList.push( layer );
		return layer;

	}

	// ------------------------------------------------------------------------------- the environment

	_navAt( vx, vz ) {

		const desc = this._desc, grid = this._grid;
		if ( ! desc || ! grid || ! grid.navMask ) return 0;
		return sampleIslandCode( grid, grid.navMask, vx - desc.cx, vz - desc.cz ) === 1 ? 1 : 0;

	}

	_lattice( x0, z0 ) {

		const L = this._L, o = this._ws, d = this.data;
		let land = false;
		for ( let j = 0; j < LN; j ++ ) {

			const vz = z0 + ( j - 1 ) * LAT;
			for ( let i = 0; i < LN; i ++ ) {

				d.worldSample( x0 + ( i - 1 ) * LAT, vz, o );
				const k = j * LN + i;
				L.h[ k ] = o.h;
				L.wet[ k ] = o.wet ? 1 : 0;
				L.swamp[ k ] = o.swamp;
				L.fresh[ k ] = o.fresh;
				L.body[ k ] = o.body;
				L.sea[ k ] = o.seaDist;
				if ( o.h > - 2.0 ) land = true;

			}

		}
		return land;

	}

	_derive( x0, z0 ) {

		const L = this._L, D = this._D, d = this.data;
		const pn = d._patchN, sb = d._seabed, fn = this._forestN;
		const M = CELL / LAT + 1;
		for ( let j = 0; j < M; j ++ ) {

			for ( let i = 0; i < M; i ++ ) {

				const k = ( j + 1 ) * LN + ( i + 1 ), q = j * M + i;
				const vx = x0 + i * LAT, vz = z0 + j * LAT;
				const h = L.h[ k ];
				const gx = ( L.h[ k + 1 ] - L.h[ k - 1 ] ) / ( 2 * LAT ), gz = ( L.h[ k + LN ] - L.h[ k - LN ] ) / ( 2 * LAT );
				const sl = 1 - 1 / Math.hypot( 1, Math.hypot( gx, gz ) );
				const sea = L.sea[ k ], body = L.body[ k ], wet = L.wet[ k ] > 0;
				const marsh = Math.max( L.swamp[ k ], wet && h > 0 ? 0.85 : 0 );
				const fs = Math.max( L.fresh[ k ] * sstep( 65, 175, sea ), marsh * 0.88 );
				const inlandBed = h < 0 && ( body >= 2 || wet );
				const outcropN = 0.5 + 0.88 * pn.fbm( vx * 0.017 - 5.3, vz * 0.017 + 2.9, 3 );
				const ribN = 0.5 + 0.88 * sb.fbm( vx * 0.05 + 1.7, vz * 0.05 - 6.1, 2 );
				const outcrop = sstep( 0.40, 0.66, outcropN * 0.75 + ribN * 0.25 );
				const farRock = sstep( 0.30, 0.52, sl ) * sstep( 5, 16, h );
				const coastCliff = sstep( 0.22, 0.42, sl ) * sstep( 2.4, 5.4, h );
				const mtnCliff = sstep( 0.24, 0.46, sl ) * sstep( 40, 110, h );
				const sheer = sstep( 0.48, 0.66, sl );
				let r = clamp01( Math.max( farRock, coastCliff * 0.95, mtnCliff ) );
				r = Math.max( r * ( 0.18 + 0.82 * outcrop ), sheer * ( 0.6 + 0.4 * outcrop ) );
				r *= 1 - marsh * 0.85 * ( 1 - sstep( 0.3, 0.5, sl ) );
				if ( inlandBed ) r *= sstep( 0.18, 0.4, sl );
				let s = 0;
				if ( ! inlandBed && h >= 0 ) {

					const coastal = ( 1 - sstep( 42, 118, sea ) ) * ( 1 - clamp01( fs * 1.8 + marsh * 2.5 ) );
					if ( h < 0.6 ) s = coastal;
					else {

						const veg = sstep( 2.5, 6.2, h ) * ( 1 - sstep( 0.30, 0.52, sl ) );
						s = coastal * ( 1 - veg ) * ( 1 - 0.9 * sstep( 0.34, 0.60, sl ) ) * ( 1 - r * 0.5 );

					}
					if ( marsh > 0.03 ) s *= 1 - marsh * ( 1 - sstep( 2.0, 3.5, h ) ) * ( 1 - sstep( 0.3, 0.52, sl ) ) * 0.95;

				}
				D.sl[ q ] = sl;
				D.beach[ q ] = s * ( 1 - sstep( 2.6, 8.8, h ) );
				D.bare[ q ] = clamp01( r * 0.88 + sstep( 0.21, 0.52, sl ) * 0.68 );
				D.coast[ q ] = 1 - sstep( 25, 260, sea );
				D.marsh[ q ] = marsh;
				D.fs[ q ] = fs;
				const fN = 0.5 + 0.88 * fn.fbm( vx / 210, vz / 210, 3 );
				const fM = 0.5 + 0.88 * fn.fbm( vx / 47 + 13.1, vz / 47 - 7.7, 2 );
				D.F[ q ] = sstep( 0.36, 0.66, fN * 0.55 + fM * 0.2 + 0.4 * sstep( 4, 40, h ) + 0.5 * Math.min( sl, 0.35 ) + 0.18 * fs - 0.16 * sstep( 200, 420, h ) );
				D.dsx[ q ] = ( L.sea[ k + 1 ] - L.sea[ k - 1 ] ) / ( 2 * LAT );
				D.dsz[ q ] = ( L.sea[ k + LN ] - L.sea[ k - LN ] ) / ( 2 * LAT );

			}

		}
