// Regression test (no GPU): the view culler against the engine's own cameras. Nothing whose root is inside a view may be
// left undrawn ("MISSED 0"), for the main camera and for the shadow cascades.  node tools/test-cull-views.mjs
import { PerspectiveCamera } from '../src/isle/engine/scene/Camera.js';
import { Matrix4, Vector3, Vector4 } from '../src/isle/engine/math/index.js';
import { ViewCull, CellSet, sectorOrder, visibleRuns } from '../src/isle/engine/CellCull.js';
import { orthoStandardZ } from '../src/isle/engine/render/Shadows.js';

let seed = 12345; const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;
function scenario( { CELL, radius, nearR, fov, aspect, eyeY, pitch, label, tris = 1 } ) {
	// cells in a disc, each with instances; "near" layer inside nearR, "far" outside
	const eye = new Vector3( 7.3, eyeY, -3.1 );
	const list = [];
	const n = Math.ceil( ( radius + CELL ) / CELL );
	for ( let dz = -n; dz <= n; dz ++ ) for ( let dx = -n; dx <= n; dx ++ ) {
		const bx = dx * CELL, bz = dz * CELL;
		const dist = Math.hypot( bx + CELL / 2 - eye.x, bz + CELL / 2 - eye.z );
		if ( dist > radius + CELL * 0.75 ) continue;
		if ( rnd() < 0.25 ) continue; // empty cells
		const count = 1 + Math.floor( rnd() * 12 );
		const pts = [];
		let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
		for ( let i = 0; i < count; i ++ ) {
			const x = bx + rnd() * CELL, z = bz + rnd() * CELL, y = rnd() * 6, r = 2 + rnd() * 10;
			pts.push( [ x, y, z, r ] );
			x0 = Math.min( x0, x - r ); x1 = Math.max( x1, x + r ); y0 = Math.min( y0, y - r ); y1 = Math.max( y1, y + r ); z0 = Math.min( z0, z - r ); z1 = Math.max( z1, z + r );
		}
		list.push( { dist, bx, bz, mx: bx + CELL / 2, mz: bz + CELL / 2, pts, box: [ x0, y0, z0, x1, y1, z1 ], layer: dist < nearR ? 0 : 1 } );
	}
	list.sort( ( a, b ) => a.dist - b.dist );
	const order = sectorOrder( list, eye.x, eye.z, CELL );
	const set = new CellSet(); set.begin( list.length );
	for ( const c of list ) set.set( c.idx, ...c.box );
	const layers = [ { spans: [], w: 0, inst: [] }, { spans: [], w: 0, inst: [] } ];
	for ( const c of order ) { const L = layers[ c.layer ]; L.spans.push( c.idx, L.w, c.pts.length ); for ( const p of c.pts ) L.inst.push( p ); L.w += c.pts.length; }

	const cull = new ViewCull();
	let worstRuns = 0, sumDrawn = 0, sumTotal = 0, sumIdeal = 0, missed = 0, views = 0;
	for ( let yawStep = 0; yawStep < 48; yawStep ++ ) {
		const cam = new PerspectiveCamera( fov, aspect, 0.1, 5000 );
		cam.position.copy( eye );
		const yaw = yawStep / 48 * Math.PI * 2;
		cam.rotation.set( pitch, yaw, 0, 'YXZ' );
		cam.updateMatrixWorld( true );
		cam.updateProjectionMatrix();
		cam.matrixWorldInverse.copy( cam.matrixWorld ).invert();
		const view = cull.view( cam );
		const vp = new Matrix4().multiplyMatrices( cam.projectionMatrix, cam.matrixWorldInverse );
		views ++;
		for ( const L of layers ) {
			const runs = visibleRuns( L.spans, set, view, [], 3 );
			worstRuns = Math.max( worstRuns, runs.length / 2 );
			const drawn = new Uint8Array( L.inst.length );
			for ( let r = 0; r < runs.length; r += 2 ) for ( let i = runs[ r ]; i < runs[ r ] + runs[ r + 1 ]; i ++ ) drawn[ i ] = 1;
			for ( let i = 0; i < L.inst.length; i ++ ) {
				sumTotal ++; if ( drawn[ i ] ) sumDrawn ++;
				// brute force: is the instance's centre inside the clip volume? then it MUST be drawn
				const p = L.inst[ i ]; const v = new Vector4( p[ 0 ], p[ 1 ], p[ 2 ], 1 ).applyMatrix4( vp );
				const inside = v.w > 0 && Math.abs( v.x ) <= v.w && Math.abs( v.y ) <= v.w && v.z >= 0 && v.z <= v.w;
				if ( inside ) { sumIdeal ++; if ( ! drawn[ i ] ) missed ++; }
			}
		}
	}
	console.log( label.padEnd( 34 ), 'cells', String( list.length ).padStart( 4 ), '| drawn', ( 100 * sumDrawn / sumTotal ).toFixed( 1 ).padStart( 5 ) + '%', '| centre-in-view', ( 100 * sumIdeal / sumTotal ).toFixed( 1 ).padStart( 5 ) + '%', '| max draws/layer', worstRuns, '| MISSED', missed );
	return { set, layers, list };
}
scenario( { CELL: 64, radius: 880, nearR: 190, fov: 60, aspect: 16 / 9, eyeY: 2, pitch: 0, label: 'trees  landscape level' } );
scenario( { CELL: 64, radius: 880, nearR: 190, fov: 60, aspect: 9 / 19.5, eyeY: 2, pitch: 0, label: 'trees  portrait level' } );
scenario( { CELL: 64, radius: 880, nearR: 190, fov: 60, aspect: 9 / 19.5, eyeY: 25, pitch: -0.9, label: 'trees  portrait looking down' } );
scenario( { CELL: 24, radius: 195, nearR: 76, fov: 60, aspect: 16 / 9, eyeY: 2, pitch: -0.2, label: 'understory landscape' } );
scenario( { CELL: 24, radius: 195, nearR: 76, fov: 60, aspect: 9 / 19.5, eyeY: 2, pitch: -0.2, label: 'understory portrait' } );
scenario( { CELL: 12, radius: 145, nearR: 52, fov: 60, aspect: 16 / 9, eyeY: 1.7, pitch: -0.15, label: 'detail  landscape' } );
scenario( { CELL: 12, radius: 145, nearR: 52, fov: 60, aspect: 9 / 19.5, eyeY: 1.7, pitch: -0.15, label: 'detail  portrait' } );
scenario( { CELL: 12, radius: 145, nearR: 52, fov: 60, aspect: 9 / 19.5, eyeY: 30, pitch: -1.2, label: 'detail  portrait steep down' } );

// ---- a shadow cascade box (orthographic, standard depth): the near cascade sees a narrow column
{
	const { set, layers } = scenario( { CELL: 64, radius: 880, nearR: 190, fov: 60, aspect: 16 / 9, eyeY: 2, pitch: 0, label: '(set for cascades)' } );
	const cull = new ViewCull();
	const sun = new Vector3( 0.45, 0.75, 0.3 ).normalize();
	for ( const [ name, r, cx, cz ] of [ [ 'cascade 0 (r 13 m)', 13.2, 10, 5 ], [ 'cascade 1 (r 48 m)', 48, 30, 12 ], [ 'cascade 2 (r 300 m)', 300, 190, 60 ] ] ) {
		const cam = { matrixWorld: new Matrix4(), matrixWorldInverse: new Matrix4(), projectionMatrix: new Matrix4(), isShadowCamera: true };
		cam.matrixWorld.lookAt( sun, new Vector3(), new Vector3( 0, 1, 0 ) );
		const back = r + 200;
		cam.matrixWorld.setPosition( new Vector3( cx, 2, cz ).addScaledVector( sun, back ) );
		cam.matrixWorldInverse.copy( cam.matrixWorld ).invert();
		orthoStandardZ( cam.projectionMatrix, - r, r, r, - r, 0.1, back + r );
		const view = cull.view( cam );
		const vp = new Matrix4().multiplyMatrices( cam.projectionMatrix, cam.matrixWorldInverse );
		const L = layers[ 0 ]; // near casters
		const runs = visibleRuns( L.spans, set, view, [], 2 );
		const drawn = new Uint8Array( L.inst.length ); let nd = 0, missed = 0, ideal = 0;
		for ( let q = 0; q < runs.length; q += 2 ) for ( let i = runs[ q ]; i < runs[ q ] + runs[ q + 1 ]; i ++ ) { drawn[ i ] = 1; nd ++; }
		for ( let i = 0; i < L.inst.length; i ++ ) { const p = L.inst[ i ]; const v = new Vector4( p[ 0 ], p[ 1 ], p[ 2 ], 1 ).applyMatrix4( vp ); const inside = Math.abs( v.x ) <= 1 && Math.abs( v.y ) <= 1 && v.z >= 0 && v.z <= 1; if ( inside ) { ideal ++; if ( ! drawn[ i ] ) missed ++; } }
		console.log( name.padEnd( 34 ), 'near casters drawn', ( 100 * nd / L.inst.length ).toFixed( 1 ).padStart( 5 ) + '%', '| centre-in-box', ( 100 * ideal / L.inst.length ).toFixed( 1 ).padStart( 5 ) + '%', '| draws', runs.length / 2, '| MISSED', missed );
	}
}
