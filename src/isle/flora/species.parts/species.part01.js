// The island's procedural plant library with 3-tier LOD (0 = fine close-up, 1 = medium mid-range,
// 2 = ultra-light far silhouette) and brooding dark-green wetland species (gnarled prop-root
// mangroves, moss-draped dark bald cypress, dead snags, dark reeds, sedge, and bayou lilies).
//
//   trees      broadleaf (4 palettes), palm, tree fern, tropical banana, mangrove (3 variants),
//              bald cypress, dead snag
//   plants     shrub (leafy / flowering / elephant ear), sedge, reed stand, lily pads,
//              cypress knees, fallen log, mossy rock, wildflowers
import { GB, V, C, mixc } from './builder.js';

/** Atlas cells as [u0, v0, u1, v1] (three.js convention: v = 0 at the bottom of the painted canvas). */
export const CELLS = {
	leaf: [ 0, 0.5, 0.5, 1 ],
	frond: [ 0.5, 0.5, 1, 1 ],
	moss: [ 0, 0, 0.5, 0.5 ],
	spray: [ 0.5, 0, 1, 0.5 ],
};

// ---- rng helpers
export function mulberry32( seed ) {

	let a = seed >>> 0;
	return () => {

		a = ( a + 0x6d2b79f5 ) >>> 0;
		let t = a;
		t = Math.imul( t ^ ( t >>> 15 ), t | 1 );
		t ^= t + Math.imul( t ^ ( t >>> 7 ), t | 61 );
		return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;

	};

}
export const rr = ( r, a, b ) => a + ( b - a ) * r();
export const lerp = ( a, b, t ) => a + ( b - a ) * t;

const TAU = Math.PI * 2;
const UP = V( 0, 1, 0 );
const cl = ( x ) => Math.max( 0, Math.min( 1, x ) );
const polar = ( a, el ) => V( Math.cos( a ) * Math.cos( el ), Math.sin( el ), Math.sin( a ) * Math.cos( el ) );
const sideOf = ( a ) => V( - Math.sin( a ), 0, Math.cos( a ) );

/** straight run with quadratic lift (+) or droop (-) */
export function path( start, dir, len, n, lift ) {

	const pts = [];
	for ( let k = 0; k <= n; k ++ ) {

		const u = k / n;
		pts.push( V( start.x + dir.x * len * u, start.y + dir.y * len * u + lift * len * u * u, start.z + dir.z * len * u ) );

	}
	return pts;

}

// =====================================================================================================
// TREES
// =====================================================================================================

const BROADLEAF_PAL = [
	[ '#1c631c', '#63a82c' ],
	[ '#287020', '#84b434' ],
	[ '#125a2c', '#3d9638' ],
	[ '#b84226', '#eb9c38' ],
];

/** BROADLEAF — fluffy canopy tree with 3-tier LOD (0 fine, 1 mid, 2 ultra-light far silhouette). */
export function broadleaf( r, lod, pal = 0 ) {

	const g = new GB();
	const H = rr( r, 13, 19 );
	const R0 = H * 0.036;
	g.swayFn = ( y ) => 0.55 * cl( y / H ) ** 2;
	const bark = C( '#523726' );
	const barkD = C( '#291c15' );
	const moss = C( '#3b571e' );
	const ph = r() * TAU;
	const top = H * 0.5;
	const lx = rr( r, - 1, 1 ) * H * 0.05;
	const lz = rr( r, - 1, 1 ) * H * 0.05;
	const cD = C( BROADLEAF_PAL[ pal ][ 0 ] );
	const cL = C( BROADLEAF_PAL[ pal ][ 1 ] );

	if ( lod >= 2 ) {

		// Ultra-low far silhouette: 2-segment 4-sided trunk + 6 large puffy canopy cards
		const tr = [ V( 0, - 0.5, 0 ), V( lx * 0.4, top * 0.5, lz * 0.4 ), V( lx, top * 1.15, lz ) ];
		g.tube( tr, ( t ) => R0 * ( 1.15 - 0.55 * t ), 4, ( t ) => mixc( barkD, bark, t ), { ao: ( t ) => 0.55 + 0.45 * t } );
		const cc = V( lx, top + H * 0.22, lz );
		g.canopy( cc, V( H * 0.34, H * 0.25, H * 0.34 ), 6, H * 0.26, CELLS.leaf, r, ( up, rg ) => mixc( cD, cL, 0.45 + up * 0.45 + ( rg() - 0.5 ) * 0.3 ), V( lx, top + H * 0.14, lz ), 0.04 );
		return g;

	}

	const trunk = [];
	const tSegs = lod === 1 ? 3 : 5;
	for ( let k = 0; k <= tSegs; k ++ ) {

		const t = k / tSegs;
		trunk.push( V( lx * t * t + Math.sin( t * 3 + ph ) * 0.3 * t, - 0.5 + t * ( top + 0.5 ), lz * t * t + Math.cos( t * 2.6 + ph ) * 0.3 * t ) );

	}
	g.tube(
		trunk,
		( t, a ) => R0 * ( 1 - 0.45 * t ) * ( 1 + ( 1 - t ) ** 7 * ( 1.1 + 0.7 * Math.sin( a * 5 + ph ) ) ),
		lod ? 5 : 9,
		( t, a ) => mixc( mixc( barkD, bark, t * 3 + 0.3 ), moss, cl( 0.7 - t * 2.5 ) * cl( Math.sin( a + ph ) + 0.3 ) ),
		{ ao: ( t ) => 0.5 + 0.5 * cl( t * 2.5 ) },
	);
	const nb = lod ? 3 : 5 + ( ( r() * 2 ) | 0 );
	const blobs = [];
	for ( let b = 0; b < nb; b ++ ) {

		const dir = polar( ( b / nb ) * TAU + rr( r, - 0.4, 0.4 ), rr( r, 0.35, 0.95 ) );
		const anchor = trunk[ Math.min( trunk.length - 1, ( lod ? 2 : 3 ) + ( b % 2 ) ) ];
		const pts = path( anchor, dir, H * rr( r, 0.24, 0.36 ), lod ? 2 : 3, 0.18 );
		g.tube( pts, ( t ) => R0 * 0.5 * ( 1 - 0.8 * t ) + 0.03, lod ? 3 : 5, () => bark, { ao: () => 0.7 } );
		blobs.push( { c: pts[ pts.length - 1 ], rad: H * rr( r, 0.16, 0.21 ) } );
		if ( ! lod ) blobs.push( { c: pts[ 2 ].clone().add( V( rr( r, - 1, 1 ), rr( r, 0.5, 1.5 ), rr( r, - 1, 1 ) ) ), rad: H * rr( r, 0.1, 0.14 ) } );

	}
	const topPt = trunk[ trunk.length - 1 ];
	blobs.push( { c: V( topPt.x, top + H * 0.3, topPt.z ), rad: H * rr( r, 0.18, 0.22 ) } );
	const cc = V();
	blobs.forEach( ( b ) => cc.add( b.c ) );
	cc.multiplyScalar( 1 / blobs.length );
	cc.y -= H * 0.06;
	for ( const b of blobs )
		g.canopy(
			b.c,
			V( b.rad * 1.15, b.rad * 0.85, b.rad * 1.15 ),
			lod ? 5 : 18,
			b.rad * ( lod ? 1.05 : 0.62 ),
			CELLS.leaf,
			r,
			( up, rg ) => mixc( cD, cL, 0.45 + up * 0.45 + ( rg() - 0.5 ) * 0.35 ),
			cc,
			0.06,
		);
	return g;

}

/** PALM — curved ringed trunk, arching pinnate fronds, coconuts. */
export function palm( r, lod ) {

	const g = new GB();
	const H = rr( r, 8.5, 14 );
	const lean = rr( r, 0.08, 0.3 ) * H;
	const la = r() * TAU;
	g.swayFn = ( y ) => 0.9 * cl( y / H ) ** 2;
	const N = lod >= 2 ? 3 : lod === 1 ? 5 : 9;
	const tr = [];
	for ( let k = 0; k <= N; k ++ ) {

		const t = k / N;
		const o = lean * Math.pow( t, 1.7 );
		tr.push( V( Math.cos( la ) * o, - 0.4 + t * ( H + 0.4 ), Math.sin( la ) * o ) );

	}
	const bA = C( '#a08a64' );
	const bB = C( '#6b583f' );
	g.tube(
		tr,
		( t ) => 0.2 * ( 1 - 0.3 * t ) * ( 1 + ( 1 - t ) ** 8 * 0.9 ) * ( 1 + ( lod ? 0 : 0.09 * Math.sin( t * H * 7 ) ) ),
		lod >= 2 ? 4 : lod === 1 ? 5 : 7,
		( t ) => mixc( bA, bB, 0.5 + 0.5 * Math.sin( t * H * 7 ) ),
		{ ao: ( t ) => 0.7 + 0.3 * t },
	);
	const top = tr[ N ];
	const nf = lod >= 2 ? 5 : lod === 1 ? 7 : 13;
	const fD = C( '#2b7d2a' );
	const fL = C( '#a4d142' );
	const fOld = C( '#b39a44' );
	for ( let i = 0; i < nf; i ++ ) {

		const a = ( i / nf ) * TAU + rr( r, - 0.25, 0.25 );
		const tier = ( i * 0.618 ) % 1;
		const L = rr( r, 3.4, 4.6 );
		const pts = path( top, polar( a, lerp( - 0.2, 1.15, tier ) ), L, lod >= 2 ? 2 : lod === 1 ? 3 : 5, - 0.6 + 0.2 * tier );
		const old = tier < 0.14;
		g.strip( pts, () => L * ( lod >= 2 ? 0.24 : 0.2 ), V( - Math.sin( a ), 0, Math.cos( a ) ), {
			cell: CELLS.frond,
			fold: lod >= 2 ? undefined : - 0.4,
			color: ( t ) => ( old ? fOld : mixc( fD, fL, t * 0.8 + 0.1 ) ),
			flut: ( t ) => 0.1 * t,
			sway: ( t ) => 0.25 * t,
			ao: ( t ) => 0.72 + 0.28 * t,
		} );

	}
	if ( ! lod ) {

		const nut = C( '#5d4a2a' );
		for ( let i = 0; i < 4; i ++ ) {

			const a = r() * TAU;
			g.blob( V( top.x + Math.cos( a ) * 0.26, top.y - 0.32, top.z + Math.sin( a ) * 0.26 ), V( 0.16, 0.19, 0.16 ), 3, 5, () => nut );

		}

	}
	g.lean = la;
	return g;

}

/** TREE FERN — fibrous trunk and a parasol of drooping fronds. */
export function treeFern( r, lod ) {

	const g = new GB();
	const H = rr( r, 2.6, 5 );
	g.swayFn = ( y ) => 0.35 * cl( y / H ) ** 2;
	const bx = rr( r, - 0.4, 0.4 );
	const bz = rr( r, - 0.4, 0.4 );
	const tr = lod >= 2 ? [ V( 0, - 0.3, 0 ), V( bx, H, bz ) ] : [ V( 0, - 0.3, 0 ), V( bx * 0.4, H * 0.5, bz * 0.4 ), V( bx, H, bz ) ];
	const tA = C( '#2d2016' );
	const tB = C( '#4a3826' );
	g.tube( tr, ( t, a ) => 0.19 * ( 1 - 0.25 * t ) * ( 1 + ( lod ? 0 : 0.12 * Math.sin( a * 4 + t * 20 ) ) ), lod >= 2 ? 3 : lod === 1 ? 4 : 7, ( t, a ) => mixc( tA, tB, 0.5 + 0.5 * Math.sin( a * 3 + t * 30 ) ), {
		ao: ( t ) => 0.65 + 0.35 * t,
	} );
	const top = tr[ tr.length - 1 ];
	const nf = lod >= 2 ? 5 : lod === 1 ? 7 : 13;
	const fD = C( '#1d631e' );
	const fL = C( '#689c32' );
	for ( let i = 0; i < nf; i ++ ) {

		const a = ( i / nf ) * TAU + rr( r, - 0.2, 0.2 );
		const L = rr( r, 2.3, 3.3 );
		const pts = path( top, polar( a, rr( r, 0.2, 0.95 ) ), L, lod >= 2 ? 2 : lod === 1 ? 3 : 5, - 0.62 );
		g.strip( pts, () => L * ( lod >= 2 ? 0.25 : 0.21 ), V( - Math.sin( a ), 0, Math.cos( a ) ), {
			cell: CELLS.frond,
			fold: lod >= 2 ? undefined : - 0.25,
			color: ( t ) => mixc( fD, fL, t * 0.7 + 0.15 ),
			flut: ( t ) => 0.08 * t,
			sway: ( t ) => 0.15 * t,
			ao: ( t ) => 0.7 + 0.3 * t,
		} );

	}
	if ( ! lod ) {

		const dead = C( '#624826' );
		for ( let i = 0; i < 4; i ++ ) {

			const a = r() * TAU;
			g.strip( path( top, polar( a, - 1.1 ), 1.7, 3, - 0.1 ), () => 0.32, V( - Math.sin( a ), 0, Math.cos( a ) ), {
				cell: CELLS.frond,
				color: () => dead,
				flut: ( t ) => 0.05 * t,
				ao: () => 0.7,
			} );

		}

	}
	return g;

}

/** TROPICAL BANANA — fleshy pseudostem with huge paddle leaves and a fruit bunch. */
export function banana( r, lod ) {

	const g = new GB();
	const H = rr( r, 2.2, 3.4 );
	g.swayFn = ( y ) => 0.3 * cl( y / H ) ** 2;
	const sA = C( '#5a6428' );
	const sB = C( '#82943a' );
	const sBr = C( '#524420' );
	const tr = lod >= 2 ? [ V( 0, - 0.3, 0 ), V( 0, H, 0 ) ] : [ V( 0, - 0.3, 0 ), V( 0.05, H * 0.5, 0.03 ), V( 0, H, 0 ) ];
	g.tube( tr, ( t ) => 0.21 * ( 1 - 0.45 * t ), lod >= 2 ? 3 : lod === 1 ? 5 : 7, ( t, a ) => mixc( mixc( sA, sB, t ), sBr, cl( Math.sin( a * 3 + t * 5 ) * 0.6 - 0.2 ) ), {
		ao: ( t ) => 0.7 + 0.3 * t,
	} );
	const nl = lod >= 2 ? 4 : lod === 1 ? 5 : 8 + ( ( r() * 3 ) | 0 );
	const lD = C( '#186a22' );
	const lL = C( '#549632' );
	const rib = C( '#96ad50' );
	for ( let i = 0; i < nl; i ++ ) {

		const a = i * 2.4 + rr( r, - 0.3, 0.3 );
		const el = rr( r, 0.3, 1.25 );
		const L = rr( r, 2.0, 3.0 );
		const W = L * rr( r, 0.15, 0.19 ) * ( lod >= 2 ? 1.15 : 1 );
		const pts = path( V( 0, H * 0.94, 0 ), polar( a, el ), L, lod >= 2 ? 2 : lod === 1 ? 3 : 6, - 0.6 * ( 1.35 - el ) );
		g.strip( pts, ( t ) => ( t < 0.12 ? 0.03 + t * 0.25 : W * Math.pow( Math.sin( Math.PI * cl( ( ( t - 0.1 ) / 0.9 ) * 0.93 + 0.04 ) ), 0.5 ) ), V( - Math.sin( a ), 0, Math.cos( a ) ), {
			fold: lod >= 2 ? undefined : 0.22,
			color: ( t, e ) => mixc( rib, mixc( lD, lL, t * 0.8 + rr( r, 0, 0.2 ) ), e ),
			flut: ( t ) => 0.07 * t,
			sway: ( t ) => 0.15 * t,
			ao: ( t ) => 0.7 + 0.3 * t,
		} );

	}
	if ( ! lod ) {

		const fruit = C( '#b8ab30' );
		const bud = C( '#5a223d' );
		g.blob( V( 0.36, H * 0.72, 0.1 ), V( 0.17, 0.3, 0.17 ), 3, 6, () => fruit, r, 0.3 );
		g.blob( V( 0.4, H * 0.72 - 0.44, 0.1 ), V( 0.09, 0.16, 0.09 ), 3, 5, () => bud );

	}
	return g;

}

const MANGROVE_PAL = [
	[ '#091f13', '#1d4423' ], // deep shadowy bayou green
	[ '#0b2216', '#214c26' ], // brooding dark mangrove olive
	[ '#071a11', '#17381d' ], // dread blackwater thicket green
];

/** MANGROVE — gnarled stilt roots arching into dark water under a brooding dark-green canopy & moss. */
export function mangrove( r, lod, variant = 0 ) {

	const g = new GB();
	const tall = variant === 1;
	const low = variant === 2;
	const H = tall ? rr( r, 9.5, 13.5 ) : low ? rr( r, 4.8, 7.2 ) : rr( r, 6.8, 10.2 );
	const hr = tall ? rr( r, 2.0, 3.1 ) : low ? rr( r, 1.3, 2.0 ) : rr( r, 1.6, 2.6 );
	g.swayFn = ( y ) => 0.28 * cl( ( y - hr ) / H ) ** 2;
	const bark = C( '#362a20' );
	const barkD = C( '#16110d' );
	const barkMoss = C( '#24301c' );
	const cD = C( MANGROVE_PAL[ variant % 3 ][ 0 ] );
	const cL = C( MANGROVE_PAL[ variant % 3 ][ 1 ] );
	const mossA = C( '#3a4636' );
	const mossB = C( '#55644d' );

	// Ultra-low far silhouette (LOD2)
	if ( lod >= 2 ) {

		const nr = 4;
		for ( let i = 0; i < nr; i ++ ) {

			const a = ( i / nr ) * TAU + rr( r, - 0.25, 0.25 );
			const R = rr( r, 1.8, 3.2 ) * ( low ? 0.9 : 1.15 );
			const y0 = hr * 0.85;
			g.tube(
				[ V( 0, y0, 0 ), V( Math.cos( a ) * R * 0.55, y0 * 0.55, Math.sin( a ) * R * 0.55 ), V( Math.cos( a ) * R, - 1.25, Math.sin( a ) * R ) ],
				( t ) => 0.11 * ( 1 - 0.3 * t ),
				3,
				( t ) => mixc( bark, barkD, t ),
				{ ao: ( t ) => 0.85 - 0.35 * t },
			);

		}
		const tt = V( rr( r, - 0.4, 0.4 ), H * 0.48, rr( r, - 0.4, 0.4 ) );
		g.tube( [ V( 0, hr * 0.5, 0 ), tt ], ( t ) => 0.24 * ( 1 - 0.35 * t ), 4, () => bark, { ao: () => 0.72 } );
		const cc = V( tt.x, tt.y + H * 0.2, tt.z );
		g.canopy( cc, V( H * 0.44, H * 0.23, H * 0.44 ), 6, H * 0.28, CELLS.leaf, r, ( up, rg ) => mixc( cD, cL, 0.32 + up * 0.48 + ( rg() - 0.5 ) * 0.25 ), V( tt.x, tt.y + H * 0.08, tt.z ), 0.04 );
		for ( let m = 0; m < 2; m ++ ) {

			const ya = r() * TAU;
			const hm = rr( r, 1.4, 2.6 ) * 0.5;
			g.card( V( tt.x + Math.cos( ya ) * H * 0.2, tt.y + H * 0.12 - hm, tt.z + Math.sin( ya ) * H * 0.2 ), V( Math.cos( ya + 1.2 ), 0, Math.sin( ya + 1.2 ) ).multiplyScalar( 0.7 ), V( 0, hm, 0 ), UP, CELLS.moss, mixc( mossA, mossB, r() ), { flut: 0.02, ao: 0.85, swayBottom: 0.6 } );

		}
		return g;

	}

	// Tangled prop / stilt roots arching far out and plunging deep into blackwater
	const nr = lod === 1 ? 7 : ( tall ? 15 : 13 );
	const rSegs = lod === 1 ? 3 : 4;
	for ( let i = 0; i < nr; i ++ ) {

		const a = ( i / nr ) * TAU + rr( r, - 0.25, 0.25 );
		const R = rr( r, 1.6, 3.6 ) * ( tall ? 1.2 : low ? 0.95 : 1.05 );
		const y0 = hr * rr( r, 0.5, 1.12 );
		const arch = rr( r, 0.35, 0.72 );
		const pts = [];
		for ( let k = 0; k <= rSegs; k ++ ) {

			const u = k / rSegs;
			const rad = R * Math.pow( u, 0.78 );
			pts.push( V( Math.cos( a ) * rad, y0 + ( - 1.35 - y0 ) * u * u + arch * Math.sin( u * Math.PI ), Math.sin( a ) * rad ) );

		}
		g.tube( pts, ( t ) => 0.105 * ( 1 - 0.38 * t ), lod === 1 ? 3 : 5, ( t ) => mixc( mixc( bark, barkMoss, ( 1 - t ) * 0.35 ), barkD, t ), { ao: ( t ) => 0.9 - 0.5 * t } );
		// Secondary forked prop root knee on fine LOD for thick tangled mangrove cage
		if ( ! lod && i % 2 === 0 ) {

			const mid = pts[ 2 ];
			const a2 = a + rr( r, - 0.45, 0.45 );
			const R2 = rr( r, 0.7, 1.5 );
			g.tube(
				[ mid.clone(), V( mid.x + Math.cos( a2 ) * R2 * 0.55, mid.y * 0.55 + 0.2, mid.z + Math.sin( a2 ) * R2 * 0.55 ), V( mid.x + Math.cos( a2 ) * R2, - 1.25, mid.z + Math.sin( a2 ) * R2 ) ],
				( t ) => 0.065 * ( 1 - 0.35 * t ),
				3,
				( t ) => mixc( bark, barkD, t ),
				{ ao: ( t ) => 0.8 - 0.4 * t },
			);

		}

	}

	const tt = V( rr( r, - 0.65, 0.65 ), H * ( low ? 0.38 : 0.46 ), rr( r, - 0.65, 0.65 ) );
	g.tube( [ V( 0, hr * 0.45, 0 ), V( tt.x * 0.45, ( hr + tt.y ) * 0.5, tt.z * 0.45 ), tt ], ( t ) => ( tall ? 0.28 : 0.23 ) * ( 1 - 0.32 * t ), lod === 1 ? 4 : 7, ( t ) => mixc( barkD, bark, 0.4 + 0.5 * t ), { ao: () => 0.72 } );

	const nb = lod === 1 ? 3 : ( tall ? 6 : 5 );
	const blobs = [];
	const nUp = V( 0, 1, 0 );
	for ( let b = 0; b < nb; b ++ ) {

		const ba = ( b / nb ) * TAU + rr( r, - 0.4, 0.4 );
		const dir = polar( ba, rr( r, low ? 0.1 : 0.18, tall ? 0.62 : 0.52 ) );
		const len = H * rr( r, 0.32, 0.48 ) * ( low ? 1.15 : 1.0 );
		const pts = path( tt, dir, len, lod === 1 ? 2 : 3, 0.1 );
		g.tube( pts, ( t ) => 0.125 * ( 1 - 0.72 * t ) + 0.028, lod === 1 ? 3 : 5, () => bark, { ao: () => 0.68 } );
		blobs.push( { c: pts[ pts.length - 1 ], rad: H * rr( r, 0.21, 0.28 ) } );
		if ( ! lod ) {

			// Hanging aerial roots dropping straight down toward the dark water
			if ( r() < 0.85 ) {

				const p = pts[ 2 ];
				const drop = rr( r, 1.6, 3.8 );
				g.tube( [ p.clone(), V( p.x + rr( r, - 0.22, 0.22 ), p.y - drop * 0.5, p.z + rr( r, - 0.22, 0.22 ) ), V( p.x + rr( r, - 0.3, 0.3 ), p.y - drop, p.z + rr( r, - 0.3, 0.3 ) ) ], () => 0.024, 3, () => barkD, { ao: () => 0.75 } );

			}
			// Draped dark swamp moss on overhanging limbs
			if ( r() < 0.7 ) {

				const p = pts[ 1 + ( ( r() * 2 ) | 0 ) ];
				const hm = rr( r, 1.3, 2.8 ) * 0.5;
				const ya = r() * TAU;
				g.card( V( p.x, p.y - hm, p.z ), V( Math.cos( ya ), 0, Math.sin( ya ) ).multiplyScalar( rr( r, 0.42, 0.82 ) ), V( 0, hm, 0 ), nUp, CELLS.moss, mixc( mossA, mossB, r() ), {
					flut: 0.03, ao: 0.86, swayBottom: 0.75, round: 0.15,
				} );

			}

		}

	}
	blobs.push( { c: V( tt.x, tt.y + H * 0.24, tt.z ), rad: H * 0.27 } );
	const cc = V( tt.x, tt.y + H * 0.06, tt.z );
	for ( const b of blobs ) {

		g.canopy(
			b.c,
			V( b.rad * 1.35, b.rad * 0.62, b.rad * 1.35 ),
			lod === 1 ? 6 : 16,
			b.rad * ( lod === 1 ? 1.0 : 0.62 ),
			CELLS.leaf,
			r,
			( up, rg ) => mixc( cD, cL, 0.3 + up * 0.5 + ( rg() - 0.5 ) * 0.28 ),
			cc,
			0.05,
		);

	}
	return g;

}

/** BALD CYPRESS — towering dark fluted buttress, brooding dark-green feathery tiers, long curtains of Spanish moss. */
export function cypress( r, lod ) {

	const g = new GB();
	const H = rr( r, 21, 31 );
	const R0 = H * 0.023;
	g.swayFn = ( y ) => 0.48 * cl( y / H ) ** 2;
	const bark = C( '#3c2d24' );
	const barkL = C( '#57483d' );
	const barkD = C( '#18120e' );
	const fD = C( '#0d2212' ); // deep brooding dread cypress shadow green
	const fL = C( '#234620' ); // dark damp swamp cypress canopy green
	const mossA = C( '#485444' );
	const mossB = C( '#687562' );
	const nfl = 5 + ( ( r() * 3 ) | 0 );
	const ph = r() * TAU;

	// Ultra-low far silhouette (LOD2)
	if ( lod >= 2 ) {

		const tr = [ V( 0, - 0.9, 0 ), V( 0, H * 0.35, 0 ), V( 0, H * 0.92, 0 ) ];
		g.tube( tr, ( t ) => R0 * ( 1.0 - 0.72 * t ) * ( 1 + ( 1 - t ) ** 4 * 1.6 ), 4, ( t ) => mixc( barkD, bark, t * 2.5 ), { ao: ( t ) => 0.5 + 0.5 * t } );
		const nUp = V( 0, 1, 0 );
		for ( let i = 0; i < 6; i ++ ) {

			const f = i / 5;
			const y = H * ( 0.45 + 0.5 * f );
			const a = i * 2.4;
			const len = H * ( 0.26 - 0.14 * f );
			const dir = polar( a, 0.12 );
			const side = V( - Math.sin( a ), 0, Math.cos( a ) );
			g.card( V( dir.x * len * 0.65, y, dir.z * len * 0.65 ), side.multiplyScalar( len * 0.72 ), dir.multiplyScalar( len * 0.7 ), nUp, CELLS.spray, mixc( fD, fL, 0.35 + f * 0.45 ), { flut: 0.03, ao: 0.85 } );
			if ( i < 3 ) {

				const hm = rr( r, 2.8, 5.0 ) * 0.5;
				const ya = a + 0.7;
				g.card( V( dir.x * len * 0.55, y - hm, dir.z * len * 0.55 ), V( Math.cos( ya ), 0, Math.sin( ya ) ).multiplyScalar( 0.9 ), V( 0, hm, 0 ), nUp, CELLS.moss, mixc( mossA, mossB, r() ), { flut: 0.02, ao: 0.9, swayBottom: 0.7 } );

			}

		}
		return g;

	}

	const tr = [];
	const tSegs = lod === 1 ? 4 : 7;
	for ( let k = 0; k <= tSegs; k ++ ) {

		const t = Math.pow( k / tSegs, 1.6 );
		tr.push( V( Math.sin( t * 4 + ph ) * 0.2 * t, - 0.9 + t * ( H + 0.9 ), Math.cos( t * 3 + ph ) * 0.2 * t ) );

	}
	g.tube(
		tr,
		( t, a ) => R0 * ( 1 - 0.72 * t ) * ( 1 + ( 1 - t ) ** 10 * ( 2.0 + 1.15 * Math.sin( a * nfl + ph ) ) ),
		lod === 1 ? 5 : 12,
		( t, a ) => mixc( mixc( barkD, bark, t * 5 + 0.25 ), barkL, cl( 0.5 + 0.5 * Math.sin( a * nfl + ph ) ) * 0.55 ),
		{ ao: ( t ) => 0.48 + 0.52 * cl( t * 4 ) },
	);
	const nb = lod === 1 ? 6 : 11;
	const nUp = V();
	for ( let i = 0; i < nb; i ++ ) {

		const f = i / ( nb - 1 );
		const y = H * ( 0.4 + 0.55 * f );
		const a = i * 2.4 + rr( r, - 0.4, 0.4 );
		const len = H * ( 0.32 - 0.2 * f ) * rr( r, 0.82, 1.18 );
		const dir = polar( a, rr( r, - 0.04, 0.28 ) );
		const side = V( - Math.sin( a ), 0, Math.cos( a ) );
		const pts = path( V( 0, y, 0 ), dir, len, lod === 1 ? 2 : 3, 0.08 );
		g.tube( pts, ( t ) => R0 * 0.32 * ( 1 - 0.8 * t ) + 0.03, lod === 1 ? 3 : 4, () => bark, { ao: () => 0.7 } );
		nUp.copy( UP ).multiplyScalar( 0.8 ).addScaledVector( dir, 0.5 ).normalize();
		const nc = lod === 1 ? 1 : 2;
		for ( let j = 0; j < nc; j ++ ) {

			const p = pts[ Math.min( pts.length - 1, 1 + j ) ].clone();
			const s = len * rr( r, 0.36, 0.48 );
			const tilt = rr( r, - 0.5, 0.5 );
			const right = side.clone().multiplyScalar( Math.cos( tilt ) * s ).addScaledVector( UP, Math.sin( tilt ) * s );
			g.card( p.addScaledVector( dir, s * 0.5 ), right, dir.clone().multiplyScalar( s ), nUp, CELLS.spray, mixc( fD, fL, r() ), { flut: 0.05, ao: 0.85 } );

		}
		const br = len * 0.32;
		g.canopy( pts[ pts.length - 1 ], V( br * 1.25, br * 0.6, br * 1.25 ), lod === 1 ? 2 : 5, br * ( lod === 1 ? 1.1 : 0.95 ), CELLS.spray, r, ( up, rg ) => mixc( fD, fL, 0.4 + up * 0.45 + ( rg() - 0.5 ) * 0.28 ), V( 0, y, 0 ), 0.05 );
		const nm = lod === 1 ? 1 : 3;
		for ( let j = 0; j < nm; j ++ ) {

			const p = pts[ Math.min( pts.length - 1, 1 + ( ( r() * 2 ) | 0 ) ) ];
			const hm = rr( r, 2.8, 5.6 ) * 0.5;
			const ya = r() * TAU;
			g.card( V( p.x, p.y - hm, p.z ), V( Math.cos( ya ), 0, Math.sin( ya ) ).multiplyScalar( rr( r, 0.55, 1.05 ) ), V( 0, hm, 0 ), nUp, CELLS.moss, mixc( mossA, mossB, r() ), {
				flut: 0.03,
				ao: 0.9,
				swayBottom: 0.9,
				round: 0.15,
			} );

		}

	}
	g.canopy( V( 0, H * 0.97, 0 ), V( H * 0.11, H * 0.07, H * 0.11 ), lod === 1 ? 3 : 8, H * 0.08, CELLS.spray, r, ( up, rg ) => mixc( fD, fL, 0.45 + up * 0.42 + ( rg() - 0.5 ) * 0.28 ), V( 0, H * 0.9, 0 ), 0.05 );
	return g;

}

/** DEAD SNAG — dark water-stained broken trunk with skeletal bare limbs and hanging moss. */
export function snag( r, lod ) {

	const g = new GB();
	const H = rr( r, 7, 14 );
	const R0 = H * 0.032 + 0.1;
	const cA = C( '#70685d' );
	const cB = C( '#443c34' );
	const cD = C( '#1d1814' );
	const moss = C( '#4a5745' );
	const ph = r() * TAU;
	const lx = rr( r, - 0.9, 0.9 );
	const lz = rr( r, - 0.9, 0.9 );

	if ( lod >= 2 ) {

		const tr = [ V( 0, - 0.5, 0 ), V( lx * 0.35, H * 0.5, lz * 0.35 ), V( lx, H, lz ) ];
		g.tube( tr, ( t ) => R0 * ( 1 - 0.55 * t ), 4, ( t ) => mixc( cD, cA, t ), { ao: ( t ) => 0.6 + 0.4 * t } );
		for ( let i = 0; i < 2; i ++ ) {

			const dir = polar( r() * TAU, rr( r, 0.15, 0.65 ) );
			const mid = tr[ 1 ].clone().addScaledVector( dir, rr( r, 1.5, 3.0 ) );
			g.tube( [ tr[ 1 ], mid ], ( t ) => R0 * 0.32 * ( 1 - t ) + 0.02, 3, () => cB );

		}
		return g;

	}

	const tr = [];
	const tSegs = lod === 1 ? 3 : 5;
	for ( let k = 0; k <= tSegs; k ++ ) {

		const t = k / tSegs;
		tr.push( V( lx * t * t + Math.sin( t * 5 + ph ) * 0.12, - 0.5 + t * ( H + 0.5 ), lz * t * t + Math.cos( t * 4 + ph ) * 0.12 ) );

	}
	const rad = ( t, a ) => R0 * ( 1 - 0.5 * t ) * ( 1 + 0.13 * Math.sin( a * 3 + ph + t * 4 ) ) * ( 1 + ( 1 - t ) ** 8 * 0.8 );
	g.tube( tr, rad, lod === 1 ? 5 : 8, ( t, a ) => mixc( mixc( cD, cA, t * 4 ), cB, 0.5 + 0.5 * Math.sin( a * 2 + t * 9 + ph ) ), { cap: true, capColor: cD, ao: ( t ) => 0.55 + 0.45 * cl( t * 3 ) } );
	const top = tr[ tr.length - 1 ];
	for ( let i = 0; i < ( lod ? 2 : 3 ); i ++ ) {

		const a = r() * TAU;
		const b = V( top.x + Math.cos( a ) * R0 * 0.3, top.y - 0.2, top.z + Math.sin( a ) * R0 * 0.3 );
		g.tube( [ b, V( b.x + Math.cos( a ) * 0.1, b.y + rr( r, 0.6, 1.5 ), b.z + Math.sin( a ) * 0.1 ) ], ( t ) => R0 * 0.2 * ( 1 - t ) + 0.005, 3, () => cA );

	}
	const nb = lod === 1 ? 2 : 4;
	for ( let i = 0; i < nb; i ++ ) {

		const k = Math.min( tr.length - 1, 1 + ( ( r() * ( tr.length - 1 ) ) | 0 ) );
		const dir = polar( r() * TAU, rr( r, 0.1, 0.7 ) );
		const len = rr( r, 1.4, 3.6 );
		const mid = tr[ k ].clone().addScaledVector( dir, len * 0.5 );
		const end = mid.clone().add( V( dir.x + rr( r, - 0.5, 0.5 ), rr( r, 0.2, 1.0 ), dir.z + rr( r, - 0.5, 0.5 ) ).multiplyScalar( len * 0.5 ) );
		g.tube( [ tr[ k ], mid, end ], ( t ) => R0 * 0.34 * ( 1 - t ) + 0.015, lod === 1 ? 3 : 5, ( t ) => mixc( cB, cA, t ) );
		if ( ! lod && r() < 0.6 ) g.tube( [ mid, mid.clone().add( V( rr( r, - 1, 1 ), rr( r, 0.3, 1.2 ), rr( r, - 1, 1 ) ) ) ], ( t ) => 0.06 * ( 1 - t ) + 0.01, 3, () => cA );
		if ( ! lod && r() < 0.55 ) {

			const hm = rr( r, 1.4, 3.0 ) * 0.5;
			const ya = r() * TAU;
			g.card( V( mid.x, mid.y - hm, mid.z ), V( Math.cos( ya ), 0, Math.sin( ya ) ).multiplyScalar( 0.5 ), V( 0, hm, 0 ), UP, CELLS.moss, moss, { flut: 0.02, ao: 0.85, swayBottom: 0.7 } );

		}

	}
	if ( ! lod ) {

		const fi = C( '#b8a06e' );
		const fo = C( '#8a4c1e' );
		for ( let i = 0; i < 4; i ++ ) {

			const a = ph + i * 0.5;
			const y = 0.8 + i * 0.45;
			const rr0 = rad( y / H, 0 ) * 0.9;
			const out = V( Math.cos( a ), 0, Math.sin( a ) );
			g.fan( V( out.x * rr0, y, out.z * rr0 ), out.clone().multiplyScalar( 0.3 ), V( - out.z, 0, out.x ).multiplyScalar( 0.3 ), 5, Math.PI, - Math.PI / 2, fi, fo, 0 );

		}

	}
	return g;

}

// =====================================================================================================
// PLANTS
// =====================================================================================================

/** SHRUB — kind 0 leafy, 1 flowering, 2 giant "elephant ear" leaves. */
export function shrub( r, lod, kind = 0 ) {

	const g = new GB();
	g.swayFn = ( y ) => 0.06 * Math.max( 0, y );
	if ( kind === 2 ) {

		const nl = lod >= 2 ? 3 : lod === 1 ? 5 : 9;
		const lD = C( '#134e1d' );
		const lL = C( '#3e7f2b' );
		const rib = C( '#7fa148' );
		const stem = C( '#365824' );
		for ( let i = 0; i < nl; i ++ ) {

			const a = i * 2.4 + rr( r, - 0.3, 0.3 );
			const el = rr( r, 0.55, 1.25 );
			const p1 = polar( a, el ).multiplyScalar( rr( r, 0.6, 1.25 ) );
			// (a stalk under every leaf at every level of detail: a leaf with none hangs in the air)
			g.tube( lod ? [ V( 0, - 0.12, 0 ), p1 ] : [ V( 0, - 0.12, 0 ), p1.clone().multiplyScalar( 0.5 ).add( V( 0, 0.12, 0 ) ), p1 ], () => ( lod ? 0.032 : 0.022 ), 3, () => stem );
			const L = rr( r, 0.75, 1.2 ) * ( lod >= 2 ? 1.15 : 1 );
			const W = L * 0.44;
			g.strip( path( p1, polar( a, el - 1.0 ), L, lod >= 2 ? 1 : lod === 1 ? 2 : 4, - 0.25 ), ( t ) => W * Math.pow( Math.sin( Math.PI * cl( t * 0.92 + 0.06 ) ), 0.45 ) * ( 1.15 - 0.5 * t ), sideOf( a ), {
				fold: lod >= 2 ? undefined : 0.14,
				color: ( t, e ) => mixc( rib, mixc( lD, lL, t * 0.6 + rr( r, 0, 0.3 ) ), e ),
				flut: ( t ) => 0.04 * t,
				ao: ( t ) => 0.72 + 0.28 * t,
			} );

		}
		return g;

	}
	const nb = lod >= 2 ? 2 : lod === 1 ? 3 : 5;
	const cD = C( kind ? '#1d5824' : '#13461a' );
	const cL = C( kind ? '#5e9632' : '#437c26' );
	const wood = C( '#3a291c' );
	const cc = V( 0, 0.45, 0 );
	const petal = C( [ '#ff6fae', '#ffa52e', '#fff3e0', '#b47cff' ][ ( r() * 4 ) | 0 ] );
	for ( let i = 0; i < nb; i ++ ) {

		const a = ( i / nb ) * TAU + rr( r, - 0.4, 0.4 );
		const d = rr( r, 0.15, 0.7 );
		const c = V( Math.cos( a ) * d, rr( r, 0.5, 1.15 ), Math.sin( a ) * d );
		const rad = rr( r, 0.48, 0.8 );
		// (its stems at every level of detail: without them the far models were clumps of leaves afloat over the ground)
		g.tube( [ V( 0, - 0.15, 0 ), c ], ( t ) => ( lod ? 0.05 : 0.035 ) * ( 1 - 0.6 * t ), 3, () => wood, { ao: () => 0.6 } );
		g.canopy( c, V( rad, rad * 0.8, rad ), lod >= 2 ? 2 : lod === 1 ? 4 : 8, rad * ( lod >= 2 ? 1.15 : 0.78 ), CELLS.leaf, r, ( up, rg ) => mixc( cD, cL, 0.4 + up * 0.45 + ( rg() - 0.5 ) * 0.3 ), cc, 0.04 );
		if ( kind === 1 && ! lod )
			for ( let k = 0; k < 4; k ++ ) {

				const dir = polar( r() * TAU, rr( r, 0.1, 1.3 ) );
				g.blob( V( c.x + dir.x * rad, c.y + dir.y * rad * 0.8, c.z + dir.z * rad ), V( 0.085, 0.085, 0.085 ), 2, 4, () => petal, undefined, 0, 1 );

			}

	}
	return g;

}

/** SEDGE — dense arching tussock with seed stalks (dark damp wetland green). */
export function sedge( r, lod ) {

	const g = new GB();
	g.swayFn = ( y ) => 0.14 * Math.max( 0, y );
	const cA = C( '#163c18' );
	const cB = C( '#4b6826' );
	const seed = C( '#4f371a' );
	const n = lod >= 2 ? 6 : lod === 1 ? 12 : 26;
	const segs = lod >= 2 ? 1 : 2;
	for ( let i = 0; i < n; i ++ ) {

		const a = r() * TAU;
		const stalk = i % 6 === 0;
		const L = stalk ? rr( r, 0.9, 1.3 ) : rr( r, 0.5, 1.0 );
		const b = V( Math.cos( a ) * rr( r, 0, 0.14 ), - 0.05, Math.sin( a ) * rr( r, 0, 0.14 ) );
		g.strip( path( b, polar( a, stalk ? rr( r, 1.2, 1.5 ) : rr( r, 0.65, 1.4 ) ), L, segs, stalk ? - 0.08 : - 0.4 ), ( t ) => ( lod >= 2 ? 0.068 : 0.045 ) * ( 1 - 0.85 * t ) + 0.005, sideOf( a + rr( r, - 0.6, 0.6 ) ), {
			color: ( t ) => ( stalk && t > 0.7 ? seed : mixc( cA, cB, t ) ),
			flut: ( t ) => 0.04 * t,
			ao: ( t ) => 0.52 + 0.48 * t,
		} );

	}
	return g;

}

/** REED STAND — dark marsh stalks with deep mahogany cattail heads and smoky plumes. */
export function reeds( r, lod ) {

	const g = new GB();
	g.swayFn = ( y ) => 0.1 * Math.max( 0, y );
	const cA = C( '#163918' );
	const cB = C( '#465824' );
	const head = C( '#3b2110' );
	const plume = C( '#999070' );
	const n = lod >= 2 ? 5 : lod === 1 ? 9 : 16;
	const segs = lod >= 2 ? 2 : 3;
	for ( let i = 0; i < n; i ++ ) {

		const a = r() * TAU;
		const d = Math.sqrt( r() ) * 0.95;
		const h = rr( r, 2.0, 3.2 );
		const la = r() * TAU;
		const pts = path( V( Math.cos( a ) * d, - 0.9, Math.sin( a ) * d ), polar( la, rr( r, 1.36, 1.54 ) ), h + 0.9, segs, - 0.03 );
		const sd = sideOf( r() * TAU );
