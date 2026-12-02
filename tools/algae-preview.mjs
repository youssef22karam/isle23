// Renders the swamp algae pattern (an exact port of the WGSL in src/isle/ocean/WaterMaterial.js) to a PNG, to judge and
// tune it without a GPU:  node tools/algae-preview.mjs out.png   (panels: 110 m, 28 m, 5 m top-down, and a perspective view)
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
// ---- exact port of the WGSL in ocean/WaterMaterial.js
const hash = ( cx, cy, per ) => {
	const wx = ( ( cx % per ) + per ) % per, wy = ( ( cy % per ) + per ) % per;
	let h = ( Math.imul( wx, 0x9E3779B1 ) + Math.imul( wy, 0x85EBCA6B ) + Math.imul( per, 0xC2B2AE35 ) ) >>> 0;
	h ^= h >>> 15; h = Math.imul( h, 0x2C1B3C6D ) >>> 0; h ^= h >>> 12; h = Math.imul( h, 0x297A2D39 ) >>> 0; h ^= h >>> 15;
	return ( h >>> 8 ) / 16777216;
};
const noise = ( x, y, per ) => {
	const ix = Math.floor( x ), iy = Math.floor( y ), fx = x - ix, fy = y - iy;
	const ux = fx * fx * fx * ( fx * ( fx * 6 - 15 ) + 10 ), uy = fy * fy * fy * ( fy * ( fy * 6 - 15 ) + 10 );
	const a = hash( ix, iy, per ), b = hash( ix + 1, iy, per ), c = hash( ix, iy + 1, per ), d = hash( ix + 1, iy + 1, per );
	return ( a + ( b - a ) * ux ) + ( ( c + ( d - c ) * ux ) - ( a + ( b - a ) * ux ) ) * uy;
};
const ss = ( a, b, x ) => { const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) ); return t * t * ( 3 - 2 * t ); };
const mix = ( a, b, t ) => a + ( b - a ) * t;
const sat = ( x ) => Math.min( 1, Math.max( 0, x ) );
export function algae( px, pz, vDepth, foot, water, O = { open: 0.64, shore: 0.575 } ) {
	const calm = 1 - ss( 1.5, 3.9, vDepth );
	if ( calm <= 0.004 ) return { col: water, mat: 0 };
	const wMid = 1 - ss( 1.2, 3.6, foot ), wFine = 1 - ss( 0.3, 0.9, foot ), wGrain = 1 - ss( 0.075, 0.22, foot ), wSpeck = 1 - ss( 0.02, 0.055, foot );
	const sx = noise( px * 0.03125 + 3.7, pz * 0.03125 + 9.1, 8 ) - 0.5, sy = noise( px * 0.03125 + 11.3, pz * 0.03125 + 5.9, 8 ) - 0.5;
	const qx = px + sx * 13, qz = pz + sy * 13;
	const aBig = noise( qx * 0.0625, qz * 0.0625, 16 );
	let aMid = 0.5, aFine = 0.5, aGrain = 0.5, aSpeck = 0.5;
	if ( wMid > 0 ) aMid = mix( 0.5, noise( qx * 0.25 + 7.1, qz * 0.25 + 2.3, 64 ), wMid );
	if ( wFine > 0 ) aFine = mix( 0.5, noise( qx + 2.9, qz + 8.3, 256 ), wFine );
	if ( wGrain > 0 ) {
		aGrain = mix( 0.5, noise( px * 4 + sx * 9, pz * 4 + sy * 9, 1024 ), wGrain );
		if ( wSpeck > 0 ) aSpeck = mix( 0.5, noise( px * 16 + 5.3, pz * 16 + 1.7, 4096 ), wSpeck );
	}
	const shoreK = 1 - ss( 0.25, 2.4, vDepth );
	const field = aBig * 0.56 + aMid * 0.28 + aFine * 0.16;
	const aa = foot * 0.1, th = mix( O.open, O.shore, shoreK );
	const fringe = ss( th - 0.035 - aa, th + 0.075 + aa, field );
	const clump = aGrain * 0.55 + aSpeck * 0.45;
	const mat = ss( 0.98 - fringe * 1.1, 1.22 - fringe * 1.1, clump ) * calm;
	const film = ss( th - 0.12 - aa, th - 0.01 + aa, field ) * ( 1 - mat ) * calm;
	const dw = [ 3.0 * ( 0.8 * 0.7 + 0.18 ) / Math.PI + 0.7 * 0.22, 3.0 * ( 0.8 * 0.7 + 0.18 ) / Math.PI + 0.7 * 0.3, 2.8 * ( 0.8 * 0.7 + 0.18 ) / Math.PI + 0.7 * 0.42 ];
	const t = sat( aMid * 0.65 + aFine * 0.45 - 0.05 );
	let alb = [ mix( 0.042, 0.1, t ), mix( 0.082, 0.162, t ), mix( 0.019, 0.03, t ) ];
	const heart = ss( 0.66, 0.92, aBig ) * 0.4;
	alb = [ mix( alb[ 0 ], 0.125, heart ), mix( alb[ 1 ], 0.15, heart ), mix( alb[ 2 ], 0.042, heart ) ];
	const k = ( 0.8 + 0.4 * clump ) * mix( 0.7, 1, ss( 0.25, 0.85, fringe ) );
	let col = water.map( ( w, i ) => mix( w, dw[ i ] * [ 0.04, 0.056, 0.02 ][ i ], film * 0.4 ) );
	col = col.map( ( w, i ) => mix( w, dw[ i ] * alb[ i ] * k, mat * 0.93 ) );
	return { col, mat };
}
function png( w, h, rgb ) {
	const raw = Buffer.alloc( ( w * 3 + 1 ) * h );
	for ( let y = 0; y < h; y ++ ) { raw[ y * ( w * 3 + 1 ) ] = 0; rgb.copy( raw, y * ( w * 3 + 1 ) + 1, y * w * 3, ( y + 1 ) * w * 3 ); }
	const crcT = new Uint32Array( 256 ).map( ( _, n ) => { let c = n; for ( let k = 0; k < 8; k ++ ) c = c & 1 ? 0xEDB88320 ^ ( c >>> 1 ) : c >>> 1; return c >>> 0; } );
	const crc = ( b ) => { let c = 0xFFFFFFFF; for ( const x of b ) c = crcT[ ( c ^ x ) & 255 ] ^ ( c >>> 8 ); return ( c ^ 0xFFFFFFFF ) >>> 0; };
	const chunk = ( t, d ) => { const l = Buffer.alloc( 4 ); l.writeUInt32BE( d.length ); const td = Buffer.concat( [ Buffer.from( t ), d ] ); const c = Buffer.alloc( 4 ); c.writeUInt32BE( crc( td ) ); return Buffer.concat( [ l, td, c ] ); };
	const ih = Buffer.alloc( 13 ); ih.writeUInt32BE( w, 0 ); ih.writeUInt32BE( h, 4 ); ih[ 8 ] = 8; ih[ 9 ] = 2;
	return Buffer.concat( [ Buffer.from( [ 137, 80, 78, 71, 13, 10, 26, 10 ] ), chunk( 'IHDR', ih ), chunk( 'IDAT', deflateSync( raw ) ), chunk( 'IEND', Buffer.alloc( 0 ) ) ] );
}
if ( process.argv[ 2 ] ) {
	const S = 400, W = S * 4, buf = Buffer.alloc( W * S * 3 );
	const tone = ( x ) => Math.round( 255 * Math.pow( sat( 1 - Math.exp( - x * 2.6 ) ), 1 / 2.2 ) );
	// a winding swamp channel: depth from a smooth "distance to bank" field
	const depthAt = ( x, z ) => { const m = Math.sin( x * 0.045 ) * 14 + Math.sin( z * 0.07 + 1.3 ) * 6; const d = 20 - Math.abs( z - 60 - m ); return d * 0.16; };
	const views = [ { size: 110, ox: 0, oz: 5 }, { size: 28, ox: 30, oz: 44 }, { size: 5, ox: 40, oz: 52 } ];
	let cover = 0, wet = 0;
	views.forEach( ( v, vi ) => { for ( let y = 0; y < S; y ++ ) for ( let x = 0; x < S; x ++ ) {
		const px = v.ox + ( x + 0.5 ) / S * v.size, pz = v.oz + ( y + 0.5 ) / S * v.size, foot = v.size / S;
		const d = depthAt( px, pz );
		let col;
		if ( d <= 0 ) col = [ 0.05, 0.045, 0.03 ]; // bank
		else { const base = [ 0.012 + 0.03 * sat( d / 3 ), 0.02 + 0.045 * sat( d / 3 ), 0.014 + 0.06 * sat( d / 3 ) ]; const r = algae( px, pz, d, foot, base ); col = r.col; if ( vi === 0 ) { wet ++; cover += r.mat; } }
		const o = ( y * W + vi * S + x ) * 3; buf[ o ] = tone( col[ 0 ] ); buf[ o + 1 ] = tone( col[ 1 ] ); buf[ o + 2 ] = tone( col[ 2 ] );
	} } );
	// perspective: an eye 1.7 m over the water looking along the channel; the footprint is the real pixel-to-pixel step
	{
		const eye = [ 6, 1.7, 62 ], tanF = Math.tan( 30 * Math.PI / 180 );
		const hit = ( x, y ) => { const dx = 1, dy = - ( ( y + 0.5 ) / S * 2 - 1 ) * tanF - 0.16, dz = ( ( x + 0.5 ) / S * 2 - 1 ) * tanF; if ( dy >= -1e-4 ) return null; const t = - eye[ 1 ] / dy; return [ eye[ 0 ] + dx * t, eye[ 2 ] + dz * t ]; };
		for ( let y = 0; y < S; y ++ ) for ( let x = 0; x < S; x ++ ) {
			const h = hit( x, y ); let col = [ 0.32, 0.45, 0.62 ];
			if ( h ) {
				const hx = hit( x + 1, y ) || h, hy = hit( x, y + 1 ) || h;
				const foot = Math.max( Math.hypot( hx[ 0 ] - h[ 0 ], hx[ 1 ] - h[ 1 ] ), Math.hypot( hy[ 0 ] - h[ 0 ], hy[ 1 ] - h[ 1 ] ) );
				const d = depthAt( h[ 0 ], h[ 1 ] );
				if ( d <= 0 ) col = [ 0.05, 0.045, 0.03 ];
				else { const fres = Math.pow( 1 - Math.min( 1, eye[ 1 ] / Math.hypot( h[ 0 ] - eye[ 0 ], eye[ 1 ], h[ 1 ] - eye[ 2 ] ) ), 5 ); const base = [ mix( 0.02, 0.3, fres ), mix( 0.035, 0.42, fres ), mix( 0.03, 0.56, fres ) ]; col = algae( h[ 0 ], h[ 1 ], d, foot, base ).col; }
			}
			const o = ( y * W + 3 * S + x ) * 3; buf[ o ] = tone( col[ 0 ] ); buf[ o + 1 ] = tone( col[ 1 ] ); buf[ o + 2 ] = tone( col[ 2 ] );
		}
	}
	writeFileSync( process.argv[ 2 ], png( W, S, buf ) );
	for ( const O of [ { open: 0.6, shore: 0.53 }, { open: 0.62, shore: 0.555 }, { open: 0.64, shore: 0.575 }, { open: 0.66, shore: 0.595 } ] ) {
		let c = 0, n = 0, deep = 0, nd = 0;
		for ( let z = 5; z < 115; z += 0.5 ) for ( let x = 0; x < 110; x += 0.5 ) { const d = depthAt( x, z ); if ( d <= 0 ) continue; const m = algae( x, z, d, 0.28, [ 0, 0, 0 ], O ).mat; n ++; c += m; if ( d > 1.6 ) { nd ++; deep += m; } }
		console.log( 'thresholds', O.open, O.shore, '-> mats cover', ( 100 * c / n ).toFixed( 1 ) + '% of the water,', ( 100 * deep / nd ).toFixed( 1 ) + '% of water deeper than 1.6 m' );
	}
	console.log( 'mat coverage of the water (110 m view):', ( 100 * cover / wet ).toFixed( 1 ) + '%' );
}
