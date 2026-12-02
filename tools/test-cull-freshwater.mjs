// Regression test (no GPU): the freshwater growth's buffers hold exactly what the original loop put there, and no
// instance in view is left undrawn.  node tools/test-cull-freshwater.mjs
globalThis.window = globalThis.window || { matchMedia: () => ( { matches: false } ), devicePixelRatio: 1, addEventListener() {} };
let Growth, CELL, B, CC, RECORD, PerspectiveCamera, Matrix4, Vector4;
try {
	( { Growth, CELL } = await import( '../src/isle/freshwater/Growth.js' ) );
	B = await import( '../src/isle/freshwater/BedScatter.js' );
	CC = await import( '../src/isle/engine/CellCull.js' );
	( { RECORD } = await import( '../src/isle/freshwater/WeedGeometry.js' ) );
	( { PerspectiveCamera } = await import( '../src/isle/engine/scene/Camera.js' ) );
	( { Matrix4, Vector4 } = await import( '../src/isle/engine/math/index.js' ) );
} catch ( e ) { console.log( 'IMPORT FAILED:', String( e && e.message ).slice( 0, 300 ) ); process.exit( 0 ); }
if ( typeof Growth !== 'function' ) { console.log( 'Growth is not exported as a class' ); process.exit( 0 ); }
let seed = 7; const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;
const PLAIN = [ 'lily', 'reed', ...B.STONE_KEYS, 'log', 'snag' ];
const plantKeys = new Set( [ 'kelpNear', 'kelpFar', 'ribbonNear', 'ribbonFar', 'lily', 'reed' ] );
const keys = [ 'kelpNear', 'kelpFar', 'ribbonNear', 'ribbonFar', ...PLAIN, ...B.ROCK_KEYS, ...B.ROCK_KEYS.map( ( k ) => k + 'Far' ), 'pebbleNear', 'pebbleFar', 'shell', ...B.TUFT_KEYS ];
const g = Object.create( Growth.prototype );
g.data = { offsetX: 512, offsetZ: -768 };
g.tier = { radius: 64, nearKelp: 16, nearRibbon: 20, nearPebble: 14, farPebble: 34, nearRock: 26 };
g.tuftReach = 64 * 0.8;
g.cull = new CC.ViewCull(); g.cellSet = new CC.CellSet();
const mk = ( k ) => { const cap = 40 + Math.floor( rnd() * 260 ); return { data: new Float32Array( cap * RECORD ), capacity: cap, n: 0, spans: [], runs: [], plant: plantKeys.has( k ), unitR: 1.2, gap: 4, geometry: { instanceCount: 0 }, mesh: { visible: false }, buffer: { updateRanges: [], needsUpdate: false } }; };
const L = g.layers = {}; for ( const k of keys ) L[ k ] = mk( k );
const srcKeys = [ 'kelp', 'ribbon', ...PLAIN, ...B.ROCK_KEYS, 'pebble', 'shell', ...B.TUFT_KEYS ];
const block = ( n ) => { const a = new Float32Array( n * RECORD ); for ( let i = 0; i < n; i ++ ) { const o = i * RECORD; a[ o ] = rnd() * CELL; a[ o + 1 ] = - rnd() * 4; a[ o + 2 ] = rnd() * CELL; a[ o + 3 ] = 0.3 + rnd() * 3; a[ o + 5 ] = 0.6 + rnd(); a[ o + 7 ] = 0.8 + rnd() * 0.6; a[ o + 10 ] = 0.7 + rnd() * 0.6; a[ o + 11 ] = rnd() * 0.4; a[ o + 12 ] = rnd(); } return a; };
const eyeV = { x: 512 + 3.3, z: -768 + 5.1 };
g.ccx = Math.floor( eyeV.x / CELL ); g.ccz = Math.floor( eyeV.z / CELL );
g.cells = new Map();
for ( let dz = -11; dz <= 11; dz ++ ) for ( let dx = -11; dx <= 11; dx ++ ) {
	if ( rnd() < 0.15 ) { g.cells.set( ( g.ccx + dx ) + ',' + ( g.ccz + dz ), { empty: true } ); continue; }
	const cell = { empty: false }; for ( const k of srcKeys ) cell[ k ] = rnd() < 0.35 ? block( 1 + Math.floor( rnd() * 5 ) ) : null;
	g.cells.set( ( g.ccx + dx ) + ',' + ( g.ccz + dz ), cell );
}
// ---- the original loop, on counters and record lists of its own
const want = {}, cnt = {}; for ( const k of keys ) { want[ k ] = []; cnt[ k ] = 0; }
const put = ( k, src, bx, bz ) => { if ( ! src ) return true; const c = src.length / RECORD; if ( cnt[ k ] + c > L[ k ].capacity ) return false; for ( let i = 0; i < c; i ++ ) { const a = new Float32Array( src.subarray( i * RECORD, ( i + 1 ) * RECORD ) ); a[ 0 ] += bx; a[ 2 ] += bz; want[ k ].push( Array.from( a ).join( ',' ) ); } cnt[ k ] += c; return true; };
const act = []; const t = g.tier;
for ( let dz = -9; dz <= 9; dz ++ ) for ( let dx = -9; dx <= 9; dx ++ ) { const cx = g.ccx + dx, cz = g.ccz + dz, cell = g.cells.get( cx + ',' + cz ); if ( ! cell || cell.empty ) continue; const dist = Math.hypot( ( cx + 0.5 ) * CELL - eyeV.x, ( cz + 0.5 ) * CELL - eyeV.z ); if ( dist > t.radius + CELL * 0.75 ) continue; act.push( { cell, dist, bx: cx * CELL - g.data.offsetX, bz: cz * CELL - g.data.offsetZ } ); }
act.sort( ( a, b ) => a.dist - b.dist );
for ( const c of act ) {
	if ( ! ( c.dist < t.nearKelp && put( 'kelpNear', c.cell.kelp, c.bx, c.bz ) ) ) put( 'kelpFar', c.cell.kelp, c.bx, c.bz );
	if ( ! ( c.dist < t.nearRibbon && put( 'ribbonNear', c.cell.ribbon, c.bx, c.bz ) ) ) put( 'ribbonFar', c.cell.ribbon, c.bx, c.bz );
	for ( const k of PLAIN ) put( k, c.cell[ k ], c.bx, c.bz );
	for ( const k of B.ROCK_KEYS ) if ( ! ( c.dist < t.nearRock && put( k, c.cell[ k ], c.bx, c.bz ) ) ) put( k + 'Far', c.cell[ k ], c.bx, c.bz );
	if ( c.dist < t.farPebble ) { if ( ! ( c.dist < t.nearPebble && put( 'pebbleNear', c.cell.pebble, c.bx, c.bz ) ) ) put( 'pebbleFar', c.cell.pebble, c.bx, c.bz ); put( 'shell', c.cell.shell, c.bx, c.bz ); }
	if ( c.dist < g.tuftReach ) for ( const k of B.TUFT_KEYS ) put( k, c.cell[ k ], c.bx, c.bz );
}
try { g.rebuild( eyeV.x, eyeV.z ); } catch ( e ) { console.log( 'rebuild threw (after the buffers were written?):', String( e.message ).slice( 0, 160 ) ); }
let bad = 0, total = 0, full = 0;
for ( const k of keys ) {
	const l = L[ k ]; total += l.n; if ( l.n === l.capacity || cnt[ k ] + 5 > l.capacity ) full ++;
	const got = []; for ( let i = 0; i < l.n; i ++ ) got.push( Array.from( l.data.subarray( i * RECORD, ( i + 1 ) * RECORD ) ).join( ',' ) );
	if ( l.n !== cnt[ k ] || got.sort().join( '|' ) !== want[ k ].slice().sort().join( '|' ) ) { bad ++; console.log( '  differs:', k, l.n, cnt[ k ] ); }
	let at = 0; for ( let i = 0; i < l.spans.length; i += 3 ) { if ( l.spans[ i + 1 ] !== at ) { bad ++; break; } at += l.spans[ i + 2 ]; } if ( at !== l.n ) { bad ++; console.log( '  spans do not tile', k ); }
}
let missed = 0, drawn = 0;
for ( let s = 0; s < 24; s ++ ) {
	const cam = new PerspectiveCamera( 60, s % 2 ? 0.46 : 1.78, 0.1, 5000 );
	cam.position.set( eyeV.x - g.data.offsetX, s % 3 ? 1.6 : -1.2, eyeV.z - g.data.offsetZ ); cam.rotation.set( -0.15, s / 24 * Math.PI * 2, 0, 'YXZ' );
	cam.updateMatrixWorld( true ); cam.updateProjectionMatrix(); cam.matrixWorldInverse.copy( cam.matrixWorld ).invert();
	const vp = new Matrix4().multiplyMatrices( cam.projectionMatrix, cam.matrixWorldInverse );
	for ( const k of keys ) { const l = L[ k ], runs = g.runsFor( l, cam ) || [ 0, l.n ], on = new Uint8Array( l.n ); for ( let r = 0; r < runs.length; r += 2 ) for ( let i = runs[ r ]; i < runs[ r ] + runs[ r + 1 ]; i ++ ) on[ i ] = 1;
		for ( let i = 0; i < l.n; i ++ ) { if ( on[ i ] ) drawn ++; const v = new Vector4( l.data[ i * RECORD ], l.data[ i * RECORD + 1 ], l.data[ i * RECORD + 2 ], 1 ).applyMatrix4( vp ); if ( v.w > 0 && Math.abs( v.x ) <= v.w && Math.abs( v.y ) <= v.w && v.z >= 0 && v.z <= v.w && ! on[ i ] ) missed ++; } }
}
console.log( 'growth layers', keys.length, '| instances', total, '| layers at capacity', full, '| drawn', ( 100 * drawn / ( total * 24 ) ).toFixed( 1 ) + '%', '| MISSED', missed, '|', bad ? 'FAILURES ' + bad : 'identical to the original' );
