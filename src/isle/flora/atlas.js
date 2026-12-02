// The foliage alpha atlas — tree2's buildAtlas (src/forest/textures.ts), painted exactly as authored: leaf
// cluster (top-left), pinnate frond (top-right), Spanish moss (bottom-left), feathery needle spray
// (bottom-right). Grey tones in RGB (the shader reads red as the leaf's tone), coverage in alpha.
//
// Uploaded to this engine as an rgba8unorm texture with a full mip chain. The fully transparent texels get a
// neutral grey (instead of the canvas' black) so the mip filter does not bleed dark fringes into the leaves.
import { Texture } from '../engine/webgpu.js';
import { generateMipmaps } from '../engine/gpu/Mipmaps.js';
import { mulberry32, rr } from './species.js';

function leafShape( ctx, len, wid ) {

	ctx.beginPath();
	ctx.moveTo( 0, 0 );
	ctx.bezierCurveTo( wid, - len * 0.25, wid * 0.75, - len * 0.8, 0, - len );
	ctx.bezierCurveTo( - wid * 0.75, - len * 0.8, - wid, - len * 0.25, 0, 0 );
	ctx.fill();

}

const gray = ( g ) => {

	const v = Math.max( 0, Math.min( 255, Math.round( g ) ) );
	return `rgb(${ v },${ v },${ v })`;

};

/** Paints the atlas into a 2S × 2S canvas (tree2's code, unchanged). */
function paintAtlas( S ) {

	const cv = document.createElement( 'canvas' );
	cv.width = cv.height = S * 2;
	const ctx = cv.getContext( '2d', { willReadFrequently: true } );
	ctx.clearRect( 0, 0, S * 2, S * 2 );
	const cell = ( ox, oy, fn ) => {

		ctx.save();
		ctx.beginPath();
		ctx.rect( ox, oy, S, S );
		ctx.clip();
		ctx.translate( ox, oy );
		fn();
		ctx.restore();

	};
	const r = mulberry32( 1234 );
	// ── leaf cluster (top-left) ──
	cell( 0, 0, () => {

		const leaves = [];
		for ( let i = 0; i < 96; i ++ ) {

			const a = r() * Math.PI * 2;
			const d = Math.pow( r(), 0.6 ) * 0.295 * S;
			leaves.push( {
				x: S / 2 + Math.cos( a ) * d,
				y: S / 2 + Math.sin( a ) * d,
				rot: a + Math.PI / 2 + ( r() - 0.5 ) * 1.5,
				len: S * rr( r, 0.11, 0.17 ),
				wid: S * rr( r, 0.042, 0.066 ),
				tone: 105 + r() * 150,
			} );

		}
		leaves.sort( ( a, b ) => a.tone - b.tone );
		for ( const l of leaves ) {

			ctx.save();
			ctx.translate( l.x, l.y );
			ctx.rotate( l.rot );
			ctx.fillStyle = gray( l.tone );
			leafShape( ctx, l.len, l.wid );
			ctx.strokeStyle = gray( l.tone - 45 );
			ctx.lineWidth = 2;
			ctx.beginPath();
			ctx.moveTo( 0, 0 );
			ctx.lineTo( 0, - l.len * 0.85 );
			ctx.stroke();
			ctx.restore();

		}

	} );
	// ── pinnate frond (top-right) : base at bottom, tip at top ──
	cell( S, 0, () => {

		const n = 34;
		for ( let k = 0; k < n; k ++ ) {

			const t = k / ( n - 1 );
			const y = S * ( 0.955 - 0.9 * t );
			const len = S * 0.47 * Math.pow( Math.sin( Math.PI * ( 0.1 + 0.9 * t ) ), 0.7 ) * ( 1 - 0.3 * t ) + 4;
			const ang = 1.12 - 0.5 * t;
			for ( const side of [ - 1, 1 ] ) {

				ctx.save();
				ctx.translate( S / 2, y );
				ctx.rotate( side * ang + ( r() - 0.5 ) * 0.12 );
				ctx.fillStyle = gray( 150 + r() * 105 );
				leafShape( ctx, len * rr( r, 0.9, 1.05 ), len * 0.1 + 3 );
				ctx.restore();

			}

		}
		ctx.strokeStyle = gray( 120 );
		ctx.lineWidth = 9;
		ctx.lineCap = 'round';
		ctx.beginPath();
		ctx.moveTo( S / 2, S * 0.985 );
		ctx.lineTo( S / 2, S * 0.05 );
		ctx.stroke();

	} );
	// ── Spanish moss (bottom-left) : hangs from the top edge ──
	cell( 0, S, () => {

		ctx.lineCap = 'round';
		ctx.fillStyle = gray( 190 );
		ctx.beginPath();
		ctx.ellipse( S / 2, S * 0.07, S * 0.36, S * 0.055, 0, 0, Math.PI * 2 );
		ctx.fill();
		for ( let i = 0; i < 30; i ++ ) {

			let x = S * rr( r, 0.14, 0.86 );
			let y = S * 0.05;
			const len = S * rr( r, 0.4, 0.9 );
			const ph = r() * 6.28;
			const amp = S * rr( r, 0.006, 0.02 );
			const tone = 130 + r() * 125;
			const seg = 16;
			for ( let s = 0; s < seg; s ++ ) {

				const t = s / seg;
				const nx = x + Math.sin( ph + s * 0.8 ) * amp;
				const ny = y + len / seg;
				ctx.strokeStyle = gray( tone - t * 30 );
				ctx.lineWidth = S * ( 0.03 * ( 1 - t ) + 0.008 );
				ctx.beginPath();
				ctx.moveTo( x, y );
				ctx.lineTo( nx, ny );
				ctx.stroke();
				x = nx;
				y = ny;

			}

		}

	} );
	// ── feathery needle spray (bottom-right) : fan from bottom centre ──
	cell( S, S, () => {

		const twigs = 9;
		for ( let k = 0; k < twigs; k ++ ) {

			const f = k / ( twigs - 1 ) - 0.5;
			const ang = f * 2.2;
			const len = S * ( 0.88 - Math.abs( f ) * 0.75 ) * rr( r, 0.9, 1.05 );
			const wmax = len * 0.115 + 6;
			ctx.save();
			ctx.translate( S / 2, S * 0.97 );
			ctx.rotate( ang );
			ctx.fillStyle = gray( 140 + r() * 115 );
			const N = 26;
			ctx.beginPath();
			ctx.moveTo( 0, 0 );
			for ( let i = 0; i <= N; i ++ ) {

				const t = i / N;
				const w = wmax * Math.pow( Math.sin( Math.PI * Math.min( 1, t * 0.95 + 0.05 ) ), 0.6 ) * ( i % 2 ? 1 : 0.5 );
				ctx.lineTo( - w, - t * len );

			}
			for ( let i = N; i >= 0; i -- ) {

				const t = i / N;
				const w = wmax * Math.pow( Math.sin( Math.PI * Math.min( 1, t * 0.95 + 0.05 ) ), 0.6 ) * ( i % 2 ? 0.5 : 1 );
				ctx.lineTo( w, - t * len );

			}
			ctx.closePath();
			ctx.fill();
			ctx.restore();

		}

	} );
	return { cv, ctx };

}

let _atlas = null;
let _pixels = null;

/** The atlas' RGBA pixels on the CPU (the imposter baker alpha-tests the leaf cards against them). */
export function floraAtlasPixels( S = 512 ) {

	if ( _pixels ) return _pixels;
	const { ctx } = paintAtlas( S );
	const W = S * 2;
	const img = ctx.getImageData( 0, 0, W, W );
	const px = img.data;
	for ( let i = 0; i < px.length; i += 4 ) {

		if ( px[ i + 3 ] < 8 ) {

			px[ i ] = 150; px[ i + 1 ] = 150; px[ i + 2 ] = 150;

		}

	}
	_pixels = { px, W };
	return _pixels;

}

/** The atlas as a mipmapped GPU texture (built once, shared by every flora material). */
export function floraAtlas( S = 512 ) {

	if ( _atlas ) return _atlas;
	const { px, W } = floraAtlasPixels( S );
	const tex = new Texture( { width: W, height: W, format: 'rgba8unorm', mips: true, label: 'floraAtlas' } );
	tex.upload( new Uint8Array( px.buffer, px.byteOffset, px.byteLength ) );
	generateMipmaps( tex );
	_atlas = tex;
	return tex;

}
