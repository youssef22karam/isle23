// Where the fresh-water plants stand and what lies on the bed among them: grown square by square round the eye,
// on the bed the island already has, under the water the island already has.
//
// Full multi-tier LOD across ALL freshwater vegetation AND ALL underwater bed props:
//   kelp      3 LODs (fine w/ floats+holdfast -> mid -> ultra-light far silhouette), thinned 30% for clarity & FPS
//   ribbons   3 LODs (5x5 -> 4x3 -> 2x2)
//   lilies    2 LODs (fine 4 pads -> coarse 3 pads)
//   reeds     2 LODs (8x3 -> 4x2)
//   rocks     3 LODs (fine -> mid -> 20-face far)
//   stones    2 LODs (detail 1 -> detail 0, distance-culled)
//   pebbles   2 LODs (detail 1 -> detail 0, distance-culled)
//   shells    2 LODs (detail 1 -> detail 0, distance-culled)
//   logs/snag 2 LODs (fine sculpted -> coarse low-poly)
//   tufts     2 LODs (full blades 3-seg -> half blades 1-seg, distance-culled)
import { Mesh } from '../engine/index.js';
import { G } from '../core/Globals.js';
import { LAYERS } from '../core/SceneRenderer.js';
import { KELP_MAX, RECORD, rng, buildKelp, buildRibbons, buildLily } from './WeedGeometry.js';
import { ViewCull, CellSet, sectorOrder, visibleRuns, NO_RUNS, CullState } from '../engine/CellCull.js';
import { ROCK_BIG, STONE_KINDS, buildRock, buildPebble, buildLog, buildSnag, buildTuft } from './BedProps.js';
import { furnishCell, ROCK_KEYS, STONE_KEYS, TUFT_KEYS, PROP_KEYS } from './BedScatter.js';
import { createWeedMaterials } from './WeedMaterial.js';
import { SWELL_SHARE, updateWeedParams } from './WeedMotion.js';
export const CELL = 8; // metres to a square of bed
export const ENV_OF = [ - 1, - 1, 0, 1, 1, 2, 1 ]; // the generator's body code -> 0 lake, 1 river, 2 wetland
const TAU = Math.PI * 2;
const EMPTY = { empty: true };
// Per quality: draw radius, LOD switching radii for every plant & prop class, scatter density, and instance caps.
export const TIERS = {
	high: {
		radius: 46, nearKelp: 10, midKelp: 20, nearRibbon: 10, midRibbon: 20, nearLily: 15, nearReed: 15,
		nearRock: 12, midRock: 23, nearStone: 14, farStone: 28, nearPebble: 8, farPebble: 18, farShell: 15,
		nearWood: 16, nearTuft: 12, thick: 0.92, rockDetail: [ 2, 3 ], fineWood: true,
		cap: {
			kelpNear: 340, kelpMid: 820, kelpFar: 1600,
			ribbonNear: 820, ribbonMid: 1800, ribbonFar: 2800,
			lilyNear: 280, lilyFar: 520,
			reedNear: 1100, reedFar: 2200,
			rockNear: 90, rockMid: 120, rockFar: 140,
			stoneNear: 140, stoneFar: 180,
			pebbleNear: 520, pebbleFar: 1800,
			shellNear: 220, shellFar: 280,
			logNear: 80, logFar: 120, snagNear: 80, snagFar: 120,
			tuftBroad: 240, tuftFine: 520, tuftMoss: 760,
		},
	},
	balanced: {
		radius: 42, nearKelp: 9, midKelp: 18, nearRibbon: 9, midRibbon: 18, nearLily: 13, nearReed: 13,
		nearRock: 11, midRock: 21, nearStone: 12, farStone: 25, nearPebble: 7, farPebble: 16, farShell: 14,
		nearWood: 14, nearTuft: 11, thick: 0.85, rockDetail: [ 2, 3 ], fineWood: true,
		cap: {
			kelpNear: 280, kelpMid: 680, kelpFar: 1350,
			ribbonNear: 680, ribbonMid: 1500, ribbonFar: 2400,
			lilyNear: 240, lilyFar: 440,
			reedNear: 920, reedFar: 1900,
			rockNear: 75, rockMid: 105, rockFar: 120,
			stoneNear: 120, stoneFar: 150,
			pebbleNear: 440, pebbleFar: 1500,
			shellNear: 180, shellFar: 240,
			logNear: 65, logFar: 100, snagNear: 65, snagFar: 100,
			tuftBroad: 200, tuftFine: 440, tuftMoss: 640,
		},
	},
	light: {
		radius: 32, nearKelp: 8, midKelp: 15, nearRibbon: 8, midRibbon: 15, nearLily: 11, nearReed: 11,
		nearRock: 9, midRock: 17, nearStone: 10, farStone: 20, nearPebble: 6, farPebble: 13, farShell: 11,
		nearWood: 11, nearTuft: 9, thick: 0.7, rockDetail: [ 2, 2 ], fineWood: false,
		cap: {
			kelpNear: 190, kelpMid: 450, kelpFar: 900,
			ribbonNear: 440, ribbonMid: 950, ribbonFar: 1600,
			lilyNear: 160, lilyFar: 300,
			reedNear: 620, reedFar: 1200,
			rockNear: 50, rockMid: 70, rockFar: 85,
			stoneNear: 80, stoneFar: 100,
			pebbleNear: 300, pebbleFar: 1000,
			shellNear: 120, shellFar: 160,
			logNear: 45, logFar: 70, snagNear: 45, snagFar: 70,
			tuftBroad: 140, tuftFine: 300, tuftMoss: 440,
		},
	},
};
const BLADE = [ [ 0.31, 0.37, 0.075 ], [ 0.19, 0.34, 0.068 ], [ 0.18, 0.25, 0.055 ] ];
const WEED_KEEP = 0.75;
// Reduce the underwater kelp forest by 30% (keep 70% of stands/stipes)
const KELP_REDUCE = 0.70;
const PAD = [ 0.032, 0.105, 0.02 ], REED = [ 0.065, 0.145, 0.03 ];
const sstep = ( a, b, x ) => { const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) ); return t * t * ( 3 - 2 * t ); };
function hash2( x, z, s ) {
	let h = Math.imul( x | 0, 374761393 ) ^ Math.imul( z | 0, 668265263 ) ^ Math.imul( s | 0, 1442695041 );
	h = Math.imul( h ^ h >>> 13, 1274126177 );
	return ( ( h ^ h >>> 16 ) >>> 0 ) / 4294967296;
}
function vnoise( x, z, s ) {
	const xi = Math.floor( x ), zi = Math.floor( z ), tx = x - xi, tz = z - zi;
	const sx = tx * tx * ( 3 - 2 * tx ), sz = tz * tz * ( 3 - 2 * tz );
	const a = hash2( xi, zi, s ), b = hash2( xi + 1, zi, s ), c = hash2( xi, zi + 1, s ), d = hash2( xi + 1, zi + 1, s );
	return ( a + ( b - a ) * sx ) * ( 1 - sz ) + ( c + ( d - c ) * sx ) * sz;
}
function put( layer, src, bx, bz ) {
	if ( ! src ) return true;
	const count = src.length / RECORD;
	if ( layer.n + count > layer.capacity ) return false;
	const dst = layer.data, o = layer.n * RECORD;
	dst.set( src, o );
	for ( let i = 0; i < count; i ++ ) {
		dst[ o + i * RECORD ] += bx;
		dst[ o + i * RECORD + 2 ] += bz;
	}
	layer.n += count;
	return true;
}
export class Growth {
	constructor( { scene, data, quality = 'balanced', riverFlow = null } ) {
		this.data = data;
		this.riverFlow = riverFlow;
		this.tier = TIERS[ quality ] || TIERS.balanced;
		this.cells = new Map();
		this.queue = [];
		this.dirty = true;
		this.ccx = NaN;
		this.ccz = NaN;
		this.tick = 0;
		const { params, plants, props, tufts } = createWeedMaterials();
		this.params = params;
		this.materials = { plants, props, tufts };
		params.fields.fadeNear.value = this.tier.radius - 7;
		params.fields.fadeFar.value = this.tier.radius - 1;
		const c = this.tier.cap;
		this.layers = {};
		this.cull = new ViewCull();
		this.cellSet = new CellSet();
		const layer = ( key, built, material, species ) => {
			const mesh = new Mesh( built.geometry, material );
			mesh.name = 'freshwater ' + key;
			mesh.frustumCulled = false;
			mesh.castShadow = false;
			mesh.receiveShadow = true;
			mesh.staticVelocity = true;
			mesh.drawParams = [ species, 0, 0 ];
			mesh.visible = false;
			mesh.layers.set( LAYERS.OPAQUE );
			scene.add( mesh );
			const pos = built.geometry.attributes.position ? built.geometry.attributes.position.array : null;
			let unitR = 1;
			if ( pos ) {
				unitR = 0;
				for ( let i = 0; i < pos.length; i += 3 ) unitR = Math.max( unitR, Math.hypot( pos[ i ], pos[ i + 1 ], pos[ i + 2 ] ) );
			}
			const index = built.geometry.index;
			const entry = this.layers[ key ] = {
				...built, mesh, n: 0, spans: [], runs: [], plant: material === plants, unitR,
				gap: index ? Math.max( 1, Math.round( 2500 / Math.max( 1, index.count / 3 ) ) ) : 16,
			};
			mesh.onBeforeRender = ( _r, _s, camera ) => { mesh.instanceRanges = this.runsFor( entry, camera ); };
		};
		// ---- 3-tier LOD for kelp and ribbon weed; 2-tier LOD for lilies and reeds
		layer( 'kelpNear', buildKelp( 0, c.kelpNear ), plants, 0 );
		layer( 'kelpMid', buildKelp( 1, c.kelpMid ), plants, 0 );
		layer( 'kelpFar', buildKelp( 2, c.kelpFar ), plants, 0 );
		layer( 'ribbonNear', buildRibbons( { blades: 5, segs: 5, across: 1, width: 0.028, splay: 0.32, seed: 311 }, c.ribbonNear ), plants, 1 );
		layer( 'ribbonMid', buildRibbons( { blades: 4, segs: 3, across: 1, width: 0.044, splay: 0.36, seed: 312, fold: 0 }, c.ribbonMid ), plants, 1 );
		layer( 'ribbonFar', buildRibbons( { blades: 2, segs: 2, across: 1, width: 0.072, splay: 0.4, seed: 314, fold: 0 }, c.ribbonFar ), plants, 1 );
		layer( 'lilyNear', buildLily( c.lilyNear, 0 ), plants, 2 );
		layer( 'lilyFar', buildLily( c.lilyFar, 1 ), plants, 2 );
		layer( 'reedNear', buildRibbons( { blades: 8, segs: 3, across: 1, width: 0.014, splay: 1.6, seed: 313, fold: 0 }, c.reedNear ), plants, 3 );
		layer( 'reedFar', buildRibbons( { blades: 4, segs: 2, across: 1, width: 0.025, splay: 1.6, seed: 315, fold: 0 }, c.reedFar ), plants, 3 );
		// ---- 3-tier LOD for rocks; 2-tier LOD for stones, pebbles, shells, sunken logs, snags, and bed tufts
		const cut = this.tier.rockDetail;
		ROCK_KEYS.forEach( ( key, kind ) => {
			const heavy = kind >= 7 && kind <= ROCK_BIG;
			layer( key, buildRock( kind, heavy ? cut[ 1 ] : cut[ 0 ], c.rockNear ), props, 0 );
			layer( key + 'Mid', buildRock( kind, heavy ? 2 : 1, c.rockMid ), props, 0 );
			layer( key + 'Far', buildRock( kind, 0, c.rockFar ), props, 0 );
		} );
		STONE_KEYS.forEach( ( key, i ) => {
			layer( key, buildRock( STONE_KINDS[ i ], 1, c.stoneNear ), props, 0 );
			layer( key + 'Far', buildRock( STONE_KINDS[ i ], 0, c.stoneFar ), props, 0 );
		} );
		layer( 'pebbleNear', buildPebble( 1, c.pebbleNear ), props, 0 );
		layer( 'pebbleFar', buildPebble( 0, c.pebbleFar ), props, 0 );
		layer( 'shellNear', buildPebble( 1, c.shellNear ), props, 2 );
		layer( 'shellFar', buildPebble( 0, c.shellFar ), props, 2 );
		layer( 'log', buildLog( c.logNear, this.tier.fineWood ), props, 1 );
		layer( 'logFar', buildLog( c.logFar, false ), props, 1 );
		layer( 'snag', buildSnag( c.snagNear, this.tier.fineWood ), props, 1 );
		layer( 'snagFar', buildSnag( c.snagFar, false ), props, 1 );
		layer( 'tuftBroad', buildTuft( 6, 41, 0.045, c.tuftBroad, 3 ), tufts, 0 );
		layer( 'tuftBroadFar', buildTuft( 3, 41, 0.068, c.tuftBroad, 1 ), tufts, 0 );
		layer( 'tuftFine', buildTuft( 7, 53, 0.022, c.tuftFine, 3 ), tufts, 0 );
		layer( 'tuftFineFar', buildTuft( 3, 53, 0.036, c.tuftFine, 1 ), tufts, 0 );
		layer( 'tuftMoss', buildTuft( 5, 59, 0.02, c.tuftMoss, 3 ), tufts, 0 );
		layer( 'tuftMossFar', buildTuft( 3, 59, 0.032, c.tuftMoss, 1 ), tufts, 0 );
		this.tops = ROCK_KEYS.map( ( key ) => this.layers[ key ].top );
		this.tuftReach = params.fields.fadeNear.value * 0.66 + CELL;
	}
	envAt( lx, lz ) {
		const d = this.data;
		const i = Math.floor( ( lx - d.origin ) / d.texel ), j = Math.floor( ( lz - d.origin ) / d.texel );
		if ( i < 0 || j < 0 || i >= d.res || j >= d.res ) return - 1;
		const e = ENV_OF[ d.fBody[ j * d.res + i ] ];
		return e === undefined ? - 1 : e;
	}
	coverAt( lx, lz ) {
		const d = this.data;
		if ( ! d.seagrass ) return 0.5;
		const i = Math.floor( ( lx - d.origin ) / d.texel ), j = Math.floor( ( lz - d.origin ) / d.texel );
		if ( i < 0 || j < 0 || i >= d.res || j >= d.res ) return 0;
		return d.seagrass[ j * d.res + i ] / 255;
	}
	flowAt( vx, vz, env ) {
		if ( env === 1 ) {
			const f = this.riverFlow ? this.riverFlow( vx, vz ) : null;
			const m = f ? Math.hypot( f[ 0 ], f[ 1 ] ) : 0;
			if ( m > 0.02 ) {
				const k = ( 0.6 + 0.4 * Math.min( 1, m ) ) / m;
				return [ f[ 0 ] * k, f[ 1 ] * k ];
			}
			const a = vnoise( vx / 90, vz / 90, 5 ) * TAU * 2;
			return [ Math.cos( a ) * 0.4, Math.sin( a ) * 0.4 ];
		}
		if ( env === 0 ) {
			const w = G.windDir.value;
			return [ w.x * 0.13, w.y * 0.13 ];
		}
		const a = vnoise( vx / 40, vz / 40, 7 ) * TAU * 2;
		return [ Math.cos( a ) * 0.04, Math.sin( a ) * 0.04 ];
	}
	generate( cx, cz ) {
		const d = this.data, q = this.tier.thick;
		const ox = cx * CELL - d.offsetX, oz = cz * CELL - d.offsetZ;
		let wet = false;
		for ( let j = 0; j <= 2 && ! wet; j ++ ) for ( let i = 0; i <= 2; i ++ ) if ( this.envAt( ox + i * CELL / 2, oz + j * CELL / 2 ) >= 0 ) { wet = true; break; }
		if ( ! wet ) return EMPTY;
		const rand = rng( ( Math.imul( cx, 73856093 ) ^ Math.imul( cz, 19349663 ) ^ 0x5f3759df ) >>> 0 );
		const vx0 = cx * CELL, vz0 = cz * CELL;
		const out = { kelp: [], ribbon: [], lily: [], reed: [] };
		for ( const k of PROP_KEYS ) out[ k ] = [];
		const stands = [];
		const flows = [];
		const flowOf = ( env ) => flows[ env ] || ( flows[ env ] = this.flowAt( vx0 + CELL / 2, vz0 + CELL / 2, env ) );
		const wind = G.windDir.value;
		const scatter = ( pitch, visit ) => {
			for ( let gz = 0; gz < CELL - 1e-6; gz += pitch ) for ( let gx = 0; gx < CELL - 1e-6; gx += pitch ) {
				const rx = Math.min( CELL, gx + rand() * pitch ), rz = Math.min( CELL, gz + rand() * pitch );
				const env = this.envAt( ox + rx, oz + rz );
				if ( env < 0 ) continue;
				const h = d.heightAt( ox + rx, oz + rz );
				visit( env, rx, rz, h, - h, vx0 + rx, vz0 + rz );
			}
		};
		// ---- kelp: reduced by 30% (KELP_REDUCE = 0.70) for open swimming lanes, better clarity and higher FPS
		scatter( 2.65, ( env, rx, rz, h, depth, vx, vz ) => {
			if ( depth < [ 1.7, 1.5, 1.0 ][ env ] || depth > [ 17, 7, 4.5 ][ env ] ) return;
			const lx = ox + rx, lz = oz + rz;
			const patch = vnoise( vx / 15, vz / 15, 11 ) + ( this.coverAt( lx, lz ) - 0.42 ) * 0.22;
			if ( patch < [ 0.41, 0.52, 0.56 ][ env ] || rand() > ( 0.38 + q * 0.42 ) * WEED_KEEP * KELP_REDUCE ) return;
			if ( Math.abs( d.heightAt( lx + 1.5, lz ) - d.heightAt( lx - 1.5, lz ) ) + Math.abs( d.heightAt( lx, lz + 1.5 ) - d.heightAt( lx, lz - 1.5 ) ) > 3.2 ) return;
			const stems = env === 0 ? 2 + Math.floor( rand() * 2.6 * ( depth > 8 ? 0.5 : 1 ) ) : 1 + Math.floor( rand() * ( env === 1 ? 2.1 : 1.7 ) );
			const flow = flowOf( env ), tone = 0.8 + rand() * 0.4, c = BLADE[ env ];
			stands.push( rx, rz, h, env, depth );
			for ( let s = 0; s < stems; s ++ ) {
				const a = rand() * TAU, bent = 0.06 + rand() * 0.2, t = tone * ( 0.9 + rand() * 0.2 );
				let L;
				if ( env === 0 ) L = depth <= 7.5 && rand() < 0.52 ? depth * ( 1.12 + rand() * 0.42 ) : depth * ( 0.28 + rand() * 0.6 );
				else if ( env === 1 ) L = depth * ( 0.6 + rand() * 0.55 );
				else L = depth * ( 0.45 + rand() * 0.45 );
				out.kelp.push( rx + Math.cos( a ) * 0.1, h - 0.04, rz + Math.sin( a ) * 0.1, Math.min( L, KELP_MAX - 0.3 ),
					rand() * TAU, rand() * TAU, depth + 0.04, 0.9 + rand() * 0.35,
					flow[ 0 ], flow[ 1 ], Math.cos( a ) * bent, Math.sin( a ) * bent,
					c[ 0 ] * t, c[ 1 ] * t, c[ 2 ] * t, SWELL_SHARE[ env ] );
			}
		} );
		// ---- ribbon weed and pondweed
		scatter( q < 0.7 ? 1.22 : 0.96, ( env, rx, rz, h, depth, vx, vz ) => {
			if ( depth < [ 0.3, 0.2, 0.15 ][ env ] || depth > [ 7, 4.5, 3 ][ env ] ) return;
			const patch = vnoise( vx / 7, vz / 7, 23 ) * 0.7 + vnoise( vx / 21, vz / 21, 29 ) * 0.3 + ( this.coverAt( ox + rx, oz + rz ) - 0.42 ) * 0.25;
			const p = sstep( [ 0.42, 0.38, 0.41 ][ env ], [ 0.58, 0.53, 0.55 ][ env ], patch ) * [ 0.62, 0.72, 0.54 ][ env ] * ( env === 0 ? 1 - sstep( 5.5, 7, depth ) : 1 );
			if ( rand() > p * WEED_KEEP ) return;
			let L;
			if ( env === 1 ) L = Math.min( depth * ( 0.9 + rand() * 0.8 ), 2.5 + rand() * 0.7 );
			else if ( env === 0 ) L = Math.min( depth * ( 0.45 + rand() * 0.5 ), 1.0 + rand() * 0.9 );
			else L = Math.min( depth * ( 0.6 + rand() * 0.55 ), 0.85 + rand() * 0.5 );
			if ( L < 0.12 ) return;
			const flow = flowOf( env ), c = BLADE[ env ], t = ( 0.75 + rand() * 0.45 ) * [ 1.15, 1.2, 0.8 ][ env ];
			out.ribbon.push( rx, h - 0.03, rz, L,
				rand() * TAU, rand() * TAU, depth + 0.03, [ 1.5, 1.0, 1.2 ][ env ] * ( 0.8 + rand() * 0.4 ),
				flow[ 0 ], flow[ 1 ], ( rand() - 0.5 ) * 0.1, ( rand() - 0.5 ) * 0.1,
				c[ 0 ] * t, c[ 1 ] * t * 1.05, c[ 2 ] * t, SWELL_SHARE[ env ] );
		} );
		// ---- lilies
		scatter( 2.4, ( env, rx, rz, h, depth, vx, vz ) => {
			if ( env === 1 || depth < 0.2 || depth > [ 2.6, 0, 2.2 ][ env ] ) return;
			if ( vnoise( vx / 11 + 31, vz / 11 - 17, 37 ) < 0.54 || rand() > ( 0.75 * q + 0.2 ) * WEED_KEEP ) return;
			const flow = flowOf( env ), t = 0.75 + rand() * 0.5;
			out.lily.push( rx, h - 0.03, rz, depth + 0.03,
				rand() * TAU, rand() * TAU, depth + 0.03, 0.8 + rand() * 0.6,
				flow[ 0 ] * 0.3, flow[ 1 ] * 0.3, ( rand() - 0.5 ) * 0.08, ( rand() - 0.5 ) * 0.08,
				PAD[ 0 ] * t, PAD[ 1 ] * t, PAD[ 2 ] * t, SWELL_SHARE[ env ] * 0.5 );
		} );
		// ---- reeds
		scatter( q < 0.7 ? 1.1 : 0.75, ( env, rx, rz, h, depth, vx, vz ) => {
			if ( depth < 0.02 || depth > [ 0.42, 0.3, 0.75 ][ env ] ) return;
			const stand = vnoise( vx / 8 - 9, vz / 8 + 5, 43 );
			if ( rand() > sstep( [ 0.5, 0.56, 0.36 ][ env ], [ 0.68, 0.72, 0.56 ][ env ], stand ) * 0.85 * WEED_KEEP ) return;
			const t = 0.75 + rand() * 0.5;
			out.reed.push( rx, h - 0.03, rz, depth + 0.9 + rand() * 1.3,
				rand() * TAU, rand() * TAU, 99, 0.85 + rand() * 0.4,
				wind.x * 0.3, wind.y * 0.3, ( rand() - 0.5 ) * 0.3, ( rand() - 0.5 ) * 0.3,
				REED[ 0 ] * t, REED[ 1 ] * t, REED[ 2 ] * t, 0 );
		} );
		// ---- the furniture of the bed, and what grows among it (BedScatter.js)
		furnishCell( {
			out, rand, scatter, flowOf, stands, thick: q, tops: this.tops,
			at: ( rx, rz ) => ( { env: this.envAt( ox + rx, oz + rz ), h: d.heightAt( ox + rx, oz + rz ) } ),
			noise: ( vx, vz, across, salt ) => vnoise( vx / across, vz / across, salt ),
		} );
		const cell = {};
		let any = false;
		for ( const k in out ) {
			cell[ k ] = out[ k ].length ? new Float32Array( out[ k ] ) : null;
			any = any || !! cell[ k ];
		}
		return any ? cell : EMPTY;
	}
	update( camera ) {
		const d = this.data, t = this.tier;
		const vx = camera.position.x + d.offsetX, vz = camera.position.z + d.offsetZ;
		const ccx = Math.floor( vx / CELL ), ccz = Math.floor( vz / CELL );
		if ( ccx !== this.ccx || ccz !== this.ccz || d.offsetX !== this.ox || d.offsetZ !== this.oz ) {
			this.ccx = ccx;
			this.ccz = ccz;
			this.ox = d.offsetX;
			this.oz = d.offsetZ;
			this.dirty = true;
			const n = Math.ceil( ( t.radius + CELL ) / CELL );
			this.queue = [];
			for ( let dz = - n; dz <= n; dz ++ ) for ( let dx = - n; dx <= n; dx ++ ) {
				if ( Math.hypot( dx, dz ) * CELL > t.radius + CELL ) continue;
				if ( ! this.cells.has( ( ccx + dx ) + ',' + ( ccz + dz ) ) ) this.queue.push( [ ccx + dx, ccz + dz, dx * dx + dz * dz ] );
			}
			this.queue.sort( ( a, b ) => a[ 2 ] - b[ 2 ] );
			if ( this.cells.size > 900 ) for ( const key of this.cells.keys() ) {
				const [ x, z ] = key.split( ',' ).map( Number );
				if ( Math.abs( x - ccx ) > n + 4 || Math.abs( z - ccz ) > n + 4 ) this.cells.delete( key );
			}
		}
		const t0 = performance.now();
		while ( this.queue.length && performance.now() - t0 < 2.5 ) {
			const [ cx, cz ] = this.queue.shift();
			const cell = this.generate( cx, cz );
			this.cells.set( cx + ',' + cz, cell );
			if ( ! cell.empty ) this.dirty = true;
		}
		this.tick = ( this.tick + 1 ) % 4;
		if ( this.dirty && ( ! this.queue.length || this.tick === 0 ) ) this.rebuild( vx, vz );
	}
	runsFor( layer, camera ) {
		if ( CullState.drawWhole || ! camera || ! camera.projectionMatrix || ! camera.matrixWorldInverse ) return null;
		if ( ! layer.spans.length ) return layer.n > 0 ? null : NO_RUNS;
		const view = this.cull.view( camera );
		return visibleRuns( layer.spans, this.cellSet, view, layer.runs[ view.slot ] || ( layer.runs[ view.slot ] = [] ), layer.gap );
	}
	animate( dt ) {
		updateWeedParams( this.params, G.time.value, dt, this.data );
	}
	rebuild( vx, vz ) {
		const d = this.data, t = this.tier, L = this.layers;
		this.dirty = false;
		const near = [];
		const n = Math.ceil( ( t.radius + CELL ) / CELL );
		for ( let dz = - n; dz <= n; dz ++ ) for ( let dx = - n; dx <= n; dx ++ ) {
			const cx = this.ccx + dx, cz = this.ccz + dz;
			const cell = this.cells.get( cx + ',' + cz );
			if ( ! cell || cell.empty ) continue;
			const dist = Math.hypot( ( cx + 0.5 ) * CELL - vx, ( cz + 0.5 ) * CELL - vz );
			if ( dist > t.radius + CELL * 0.75 ) continue;
			const bx = cx * CELL - d.offsetX, bz = cz * CELL - d.offsetZ;
			near.push( { cell, dist, bx, bz, mx: bx + CELL / 2, mz: bz + CELL / 2, jobs: [] } );
		}
		near.sort( ( a, b ) => a.dist - b.dist );
		for ( const k in L ) L[ k ].n = 0;
		const take = ( layer, src, c ) => {
			const ok = put( layer, src, c.bx, c.bz );
			if ( ok && src ) c.jobs.push( layer, src );
			return ok;
		};
		// Helper for 3-tier LOD routing with graceful cascade fallback if a nearer tier cap fills
		const route3 = ( c, src, nearL, midL, farL, dNear, dMid ) => {
			if ( ! src ) return;
			if ( c.dist < dNear && take( nearL, src, c ) ) return;
			if ( c.dist < dMid && take( midL, src, c ) ) return;
			take( farL, src, c );
		};
		const route2 = ( c, src, nearL, farL, dNear ) => {
			if ( ! src ) return;
			if ( c.dist < dNear && take( nearL, src, c ) ) return;
			take( farL, src, c );
		};
		for ( const c of near ) {
			// ---- freshwater plants (3-tier kelp & ribbon, 2-tier lily & reed)
			route3( c, c.cell.kelp, L.kelpNear, L.kelpMid, L.kelpFar, t.nearKelp, t.midKelp );
			route3( c, c.cell.ribbon, L.ribbonNear, L.ribbonMid, L.ribbonFar, t.nearRibbon, t.midRibbon );
			route2( c, c.cell.lily, L.lilyNear, L.lilyFar, t.nearLily );
			route2( c, c.cell.reed, L.reedNear, L.reedFar, t.nearReed );
			// ---- underwater rocks (3-tier LOD: fine -> mid -> 20-face far)
			for ( const k of ROCK_KEYS ) route3( c, c.cell[ k ], L[ k ], L[ k + 'Mid' ], L[ k + 'Far' ], t.nearRock, t.midRock );
			// ---- loose stones (2-tier LOD, culled beyond farStone)
			if ( c.dist < t.farStone ) {
				for ( const k of STONE_KEYS ) route2( c, c.cell[ k ], L[ k ], L[ k + 'Far' ], t.nearStone );
			}
			// ---- pebbles & mussel shells (2-tier LOD, distance-culled)
			if ( c.dist < t.farPebble ) route2( c, c.cell.pebble, L.pebbleNear, L.pebbleFar, t.nearPebble );
			if ( c.dist < t.farShell ) route2( c, c.cell.shell, L.shellNear, L.shellFar, t.nearPebble );
			// ---- sunken wood (2-tier LOD)
			route2( c, c.cell.log, L.log, L.logFar, t.nearWood );
			route2( c, c.cell.snag, L.snag, L.snagFar, t.nearWood );
			// ---- bed tufts (2-tier LOD, distance-culled)
			if ( c.dist < this.tuftReach ) {
				for ( const k of TUFT_KEYS ) route2( c, c.cell[ k ], L[ k ], L[ k + 'Far' ], t.nearTuft );
			}
		}
		const order = sectorOrder( near, vx - d.offsetX, vz - d.offsetZ, CELL );
		this.cellSet.begin( near.length );
		for ( const c of near ) {
			let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = - Infinity, y1 = - Infinity, z1 = - Infinity;
			for ( let j = 0; j < c.jobs.length; j += 2 ) {
				const layer = c.jobs[ j ], a = c.jobs[ j + 1 ];
				for ( let i = 0; i < a.length; i += RECORD ) {
					const size = Math.max( a[ i + 3 ], 0.05 );
					let r;
					if ( layer.plant ) r = size * Math.max( 1, a[ i + 7 ] ) * 1.05 + 2.2;
					else {
						const m = Math.max( 1, a[ i + 5 ], a[ i + 7 ], a[ i + 10 ] );
						r = layer.unitR * size * m * 1.25 + Math.abs( a[ i + 11 ] ) * size * m + 0.6;
					}
					if ( ! ( r < 40 ) ) r = 40;
					const x = c.bx + a[ i ], y = a[ i + 1 ], z = c.bz + a[ i + 2 ];
					if ( x - r < x0 ) x0 = x - r;
					if ( x + r > x1 ) x1 = x + r;
					if ( y - r < y0 ) y0 = y - r;
					if ( y + r > y1 ) y1 = y + r;
					if ( z - r < z0 ) z0 = z - r;
					if ( z + r > z1 ) z1 = z + r;
				}
			}
			this.cellSet.set( c.idx, x0, y0, z0, x1, y1, z1 );
		}
		for ( const k in L ) {
			L[ k ].n = 0;
			L[ k ].spans.length = 0;
		}
		for ( const c of order ) {
			const jobs = c.jobs;
			for ( let j = 0; j < jobs.length; j += 2 ) {
				const layer = jobs[ j ], first = layer.n;
				put( layer, jobs[ j + 1 ], c.bx, c.bz );
				layer.spans.push( c.idx, first, layer.n - first );
			}
			c.jobs = null;
		}
		this.count = 0;
		for ( const k in L ) {
			const layer = L[ k ];
			layer.geometry.instanceCount = layer.n;
			layer.mesh.visible = layer.n > 0;
			this.count += layer.n;
			if ( layer.n === 0 ) continue;
			if ( Array.isArray( layer.buffer.updateRanges ) ) {
				layer.buffer.updateRanges.length = 0;
				layer.buffer.updateRanges.push( { start: 0, count: layer.n * RECORD } );
			}
			layer.buffer.needsUpdate = true;
		}
	}
}
