// CellCull — exact view culling for the instanced detail (the rocks on land, the growth in the inland water).
//
// The detail is streamed in square cells round the eye and drawn as a handful of instanced layers. Every
// layer used to be drawn whole: the full disc round the camera, in the main view and then again in each shadow
// cascade. But a view only ever sees a wedge of that disc, and a near shadow cascade a column a few metres wide,
// so most of the triangles sent to the GPU were clipped away after their vertex work was done.
//
// Here a layer's instance buffer is written cell by cell in SECTOR ORDER (by bearing from the eye, nearest first
// within a bearing), and every pass draws only the runs of cells whose bounds meet that pass's own frustum - the
// main camera's, or one cascade's box. A wedge of the disc is a few consecutive sectors, so a layer is still drawn
// in one to three draw calls; they simply leave out what the pass cannot see.
//
// Nothing that can be seen is dropped. A cell's bounds hold every instance in it at its largest: its geometry's
// full reach at its largest scale (see RockProps / Growth). What is on
// the screen is the same picture, pixel for pixel; what changes is how many triangles were processed to make it.

const SECTORS = 32;
const MAX_RUNS = 8;
const TAU = Math.PI * 2;

export const NO_RUNS = Object.freeze( [] );

// While the island loads, every layer is drawn once in full whatever the view: its pipeline is then compiled behind
// the loading screen (as it always was), not when the detail first comes into sight. The app turns this off as it
// starts the frame loop.
export const CullState = { drawWhole: false };

// The frustum of each camera a pass is drawn with (the main one, the shadow cascades), as six clip planes.
export class ViewCull {

	constructor() {

		this.views = [];
		this._stamp = 1;

	}

	// The planes are worked out again only when the camera's matrices have changed; `stamp` names that state, so
	// a cell tested against it once is not tested again by the next layer.
	view( camera ) {

		let v = null;
		for ( let i = 0; i < this.views.length; i ++ ) if ( this.views[ i ].camera === camera ) { v = this.views[ i ]; break; }
		if ( ! v ) {

			v = { camera, slot: this.views.length, m: new Float64Array( 16 ), planes: new Float64Array( 24 ), stamp: 0 };
			this.views.push( v );

		}

		const p = camera.projectionMatrix.elements, w = camera.matrixWorldInverse.elements, m = v.m;
		let changed = v.stamp === 0;
		for ( let c = 0; c < 4; c ++ ) {

			const w0 = w[ c * 4 ], w1 = w[ c * 4 + 1 ], w2 = w[ c * 4 + 2 ], w3 = w[ c * 4 + 3 ];
			for ( let r = 0; r < 4; r ++ ) {

				const x = p[ r ] * w0 + p[ 4 + r ] * w1 + p[ 8 + r ] * w2 + p[ 12 + r ] * w3;
				if ( x !== m[ c * 4 + r ] ) { m[ c * 4 + r ] = x; changed = true; }

			}

		}

		if ( changed ) {

			// clip volume: -w <= x <= w, -w <= y <= w, 0 <= z <= w (the same for reversed and standard depth:
			// with an infinite reversed far plane the z >= 0 plane is a constant that rejects nothing)
			const P = v.planes;
			for ( let k = 0; k < 4; k ++ ) {

				const r0 = m[ k * 4 ], r1 = m[ k * 4 + 1 ], r2 = m[ k * 4 + 2 ], r3 = m[ k * 4 + 3 ];
				P[ k ] = r3 + r0;
				P[ 4 + k ] = r3 - r0;
				P[ 8 + k ] = r3 + r1;
				P[ 12 + k ] = r3 - r1;
				P[ 16 + k ] = r2;
				P[ 20 + k ] = r3 - r2;

			}

			v.stamp = ++ this._stamp;

		}

		return v;

	}

}

// The bounds of the cells one system has in its buffers (in the order of its distance-sorted list).
export class CellSet {

	constructor() {

		this.n = 0;
		this.box = new Float32Array( 6 * 128 );
		this.seen = new Int32Array( 128 );
		this.vis = new Uint8Array( 128 );

	}

	begin( n ) {

		if ( n > this.seen.length ) {

			const cap = Math.max( n, this.seen.length * 2 );
			this.box = new Float32Array( 6 * cap );
			this.seen = new Int32Array( cap );
			this.vis = new Uint8Array( cap );

		} else this.seen.fill( 0 );

		this.n = n;

	}

	set( i, x0, y0, z0, x1, y1, z1 ) {

		const b = this.box, o = i * 6;
		b[ o ] = x0; b[ o + 1 ] = y0; b[ o + 2 ] = z0;
		b[ o + 3 ] = x1; b[ o + 4 ] = y1; b[ o + 5 ] = z1;

	}

	// does cell i reach into the view? (box against the six planes: the corner farthest along each plane's normal)
	test( i, view ) {

		if ( this.seen[ i ] === view.stamp ) return this.vis[ i ] === 1;
		this.seen[ i ] = view.stamp;
		const b = this.box, o = i * 6, P = view.planes;
		let inside = 1;
		for ( let k = 0; k < 24; k += 4 ) {

			const a = P[ k ], bb = P[ k + 1 ], c = P[ k + 2 ];
			const d = a * ( a > 0 ? b[ o + 3 ] : b[ o ] ) + bb * ( bb > 0 ? b[ o + 4 ] : b[ o + 1 ] ) + c * ( c > 0 ? b[ o + 5 ] : b[ o + 2 ] ) + P[ k + 3 ];
			if ( d < 0 ) { inside = 0; break; }

		}

		this.vis[ i ] = inside;
		return inside === 1;

	}

}

// The order cells are written into the buffers. `list` is sorted nearest first; each entry gets its place in that
// list (idx) and is given the bearing of its centre (mx, mz) from the eye. The cells round the eye come first
// (they are in every view), then sector after sector, nearest first within each: so the cells inside any wedge
// of the disc lie next to one another in the buffer, and near things are still drawn before far ones.
export function sectorOrder( list, eyeX, eyeZ, cellSize ) {

	for ( let i = 0; i < list.length; i ++ ) {

		const c = list[ i ];
		c.idx = i;
		if ( c.dist < cellSize * 1.25 ) { c.ord = i; continue; }
		let s = Math.floor( ( Math.atan2( c.mz - eyeZ, c.mx - eyeX ) + Math.PI ) / TAU * SECTORS );
		if ( ! ( s >= 0 ) ) s = 0;
		if ( s >= SECTORS ) s = SECTORS - 1;
		c.ord = ( s + 1 ) * 65536 + i;

	}

	return list.slice().sort( ( a, b ) => a.ord - b.ord );

}

function mergeRuns( out, gap ) {

	let w = 0;
	for ( let r = 2; r < out.length; r += 2 ) {

		const end = out[ w ] + out[ w + 1 ];
		if ( out[ r ] - end <= gap ) out[ w + 1 ] = out[ r ] + out[ r + 1 ] - out[ w ];
		else { w += 2; out[ w ] = out[ r ]; out[ w + 1 ] = out[ r + 1 ]; }

	}

	if ( out.length ) out.length = w + 2;

}

// spans: [ cell, first instance, count, ... ] in buffer order. Fills `out` with the [ first, count ] runs of
// instances whose cells are in the view. Runs closer together than `gap` instances are drawn as one (a few
// unseen instances cost less than another draw call), and a layer never takes more than MAX_RUNS draws.
export function visibleRuns( spans, cells, view, out, gap ) {

	out.length = 0;
	let end = - 1e9;
	for ( let i = 0; i < spans.length; i += 3 ) {

		if ( ! cells.test( spans[ i ], view ) ) continue;
		const first = spans[ i + 1 ], count = spans[ i + 2 ];
		const k = out.length;
		if ( k && first - end <= gap ) out[ k - 1 ] = first + count - out[ k - 2 ];
		else out.push( first, count );
		end = first + count;

	}

	let g = gap;
	while ( out.length > MAX_RUNS * 2 ) {

		g = g * 4 + 8;
		mergeRuns( out, g );

	}

	return out;

}
