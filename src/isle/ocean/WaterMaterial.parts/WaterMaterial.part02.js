			// off it, and a thin olive film lies on the water round it.
			// Every scale of the pattern is weighed by what this pixel can show of it: a scale finer than the
			// pixel's footprint on the water is replaced by its own mean, and the edge of a mat is never sharper
			// than a pixel. So far water shows soft mats, not a shimmer of dashes; near water shows the fronds.
			let calm = smoothstep( 0.12, 0.6, swampMirror ) * ( 1.0 - smoothstep( 1.5, 3.9, vDepth ) );
			if ( calm > 0.004 ) {
				let aP = pos.xz;
				let wMid = 1.0 - smoothstep( 1.2, 3.6, algaeFoot );
				let wFine = 1.0 - smoothstep( 0.3, 0.9, algaeFoot );
				let wGrain = 1.0 - smoothstep( 0.075, 0.22, algaeFoot );
				let wSpeck = 1.0 - smoothstep( 0.02, 0.055, algaeFoot );
				let aSw = vec2f( _algaeNoise( aP * 0.03125 + vec2f( 3.7, 9.1 ), 8 ), _algaeNoise( aP * 0.03125 + vec2f( 11.3, 5.9 ), 8 ) ) - 0.5;
				let aQ = aP + aSw * 13.0;
				let aBig = _algaeNoise( aQ * 0.0625, 16 );
				var aMid = 0.5;
				var aFine = 0.5;
				var aGrain = 0.5;
				var aSpeck = 0.5;
				if ( wMid > 0.0 ) { aMid = mix( 0.5, _algaeNoise( aQ * 0.25 + vec2f( 7.1, 2.3 ), 64 ), wMid ); }
				if ( wFine > 0.0 ) { aFine = mix( 0.5, _algaeNoise( aQ + vec2f( 2.9, 8.3 ), 256 ), wFine ); }
				if ( wGrain > 0.0 ) {
					aGrain = mix( 0.5, _algaeNoise( aP * 4.0 + aSw * 9.0, 1024 ), wGrain );
					if ( wSpeck > 0.0 ) { aSpeck = mix( 0.5, _algaeNoise( aP * 16.0 + vec2f( 5.3, 1.7 ), 4096 ), wSpeck ); }
				}
				// where the mats are: more of the water along the banks, less of it out in the open
				let shoreK = 1.0 - smoothstep( 0.25, 2.4, vDepth );
				let field = aBig * 0.56 + aMid * 0.28 + aFine * 0.16;
				let aa = algaeFoot * 0.1;
				let th = mix( 0.64, 0.575, shoreK );
				// 0 on open water, 1 well inside a mat: a metre or two of fringe between
				let fringe = smoothstep( th - 0.035 - aa, th + 0.075 + aa, field );
				// clumps and fronds: all of them inside the mat, fewer and fewer across its fringe
				let clump = aGrain * 0.55 + aSpeck * 0.45;
				let cover = smoothstep( 0.98 - fringe * 1.1, 1.22 - fringe * 1.1, clump ) * calm;
				let film = smoothstep( th - 0.12 - aa, th - 0.01 + aa, field ) * ( 1.0 - cover ) * calm;
				let dwLight = sunLight * ( max( L.y, 0.0 ) * 0.7 + 0.18 ) * INV_PI + frame.skyIrradiance * 0.7;
				// deep brooding bayou duckweed: dark forest moss green, shadowed olive-black at its rim
				var matAlb = mix( vec3f( 0.016, 0.042, 0.014 ), vec3f( 0.044, 0.082, 0.022 ), sat( aMid * 0.65 + aFine * 0.45 - 0.05 ) );
				matAlb = mix( matAlb, vec3f( 0.056, 0.078, 0.026 ), smoothstep( 0.66, 0.92, aBig ) * 0.35 );
				matAlb *= ( 0.78 + 0.38 * clump ) * mix( 0.65, 1.0, smoothstep( 0.25, 0.85, fringe ) );
				water = mix( water, dwLight * vec3f( 0.022, 0.036, 0.014 ), film * 0.42 );
				water = mix( water, dwLight * matAlb, cover * 0.92 );
			}
		}
		let swampFoam = foam * ( 1.0 - swampMirror * 0.90 );
		let shaded = mix( water, foamCol + sunSpec * 0.05, sat( swampFoam ) );
		// fade into the sand right at the leading edge (anti-aliased by the film thickness)
		let edgeAA = smoothstep( 0.0, max( fwidth( thickness ) * 1.5, 0.004 ), thickness );
		// contact shadow: the sand just ahead of the advancing edge is darkened (the bead's
		// shadow and the wetting front), fading within ~15 cm
		outCol = shaded;
		if ( edgeAA < 1.0 ) {
			let contact = smoothstep( -0.16, -0.005, frontD ) * ( 1.0 - edgeAA ) * uprush;
			let sandC = textureSampleLevel( waterSceneColor, smpLinearClamp, screenUV, 0.0 ).rgb * ( 1.0 - 0.3 * contact );
			outCol = mix( sandC, shaded, edgeAA );
		}

	} else {

		// ================= BELOW WATER (looking up at the surface) =================
		let N = Nview;
		let NdV = max( dot( N, V ), 1e-4 );
		// from water (n=1.333) into air: eta = 1/1.333
		let F = fresnelDielectric( NdV, ${ ( 1 / IOR ).toFixed( 8 ) } );
		let Tt = refract( - V, N, ${ IOR } );
		let tValid = dot( Tt, Tt ) > 0.5;
		let Td = normalize( select( vec3f( 0.0, 1.0, 0.0 ), Tt, tValid ) );
		// sky through Snell's window; the sun disk is bounded so grazing refractions of it far
		// away cannot bloom through the fog
		let skyT = min( skyRadianceWithClouds( Td, true ), vec3f( 60.0 ) );

		// total internal reflection mirrors the lit water body below: the radiance of an
		// infinitely long view ray through the medium in the reflected direction
		let sigA = frame.waterAbsorption; let sigS = frame.waterScattering; let sigT = sigA + sigS;
		let bb = sigS * mat.backscatter;
		let albedoMS = bb * ( 0.33 * 4.0 ) / ( sigA + bb );
		let Rr = reflect( - V, N );
		let LsU = - refract( - L, vec3f( 0.0, 1.0, 0.0 ), 1.0 / ${ IOR } );
		let muU = max( LsU.y, 0.15 );
		let phR = waterPhaseHG( dot( Rr, LsU ), 0.86 ) * 0.7 + ${ ( 0.3 / ( 4 * Math.PI ) ).toFixed( 8 ) };
		let kS = sigT * ( 1.0 - min( Rr.y, 0.0 ) / muU );
		let kA = sigT * ( 1.0 - min( Rr.y, 0.0 ) / 0.8 );
		let eSunU = sunLight * ( 1.0 - fresnelDielectric( max( L.y, 0.02 ), ${ IOR } ) );
		let deepCol = eSunU * ( sigS * phR + albedoMS * sigT * INV_PI ) / kS
			+ frame.skyIrradiance * PI * ( sigS * ( 1.0 / ( 4.0 * PI ) ) + albedoMS * sigT * INV_PI ) / kA;

		// objects above the water seen through Snell's window (from the viewport)
		let sceneDepthC = _waterSceneDepthAt( screenUV );
		let sceneZ = - viewDepth( sceneDepthC );
		let hasObj = posV.z - sceneZ > 0.0 && sceneZ > - frame.far * 0.9;
		let objCol = textureSampleLevel( waterSceneColor, smpLinearClamp, screenUV, 0.0 ).rgb;
		let transmittedU = select( skyT, objCol, hasObj );

		let foamUnder = ( frame.skyIrradiance + sunLight * 0.5 ) * 0.25;
		outCol = mix( transmittedU * ( 1.0 - F ) + deepCol * F, foamUnder, sat( foam ) * 0.7 );

	}

	// debug views: 1 = back faces red, 2 = normals, 3 = foam, 7 = the seabed seen through, 12 = its source
	let dbg = mat.debugMode;
	var res = min( outCol, vec3f( 16000.0 ) );
	if ( dbg == 1 ) {
		res = select( vec3f( 50.0, 0.0, 0.0 ), res, in.front );
	} else if ( dbg == 2 ) {
		res = Nview * 0.5 + 0.5;
	} else if ( dbg == 3 ) {
		res = vec3f( foam );
	} else if ( dbg == 4 ) {
		let nanN = Nup.x != Nup.x || Nup.y != Nup.y || Nup.z != Nup.z;
		let nanL = lagXZ.x != lagXZ.x || lagXZ.y != lagXZ.y;
		let big = length( surf.slopes ) > 4.0;
		res = vec3f( select( 0.0, 1.0, nanN ), select( 0.0, 1.0, nanL ), select( 0.0, 1.0, big ) ) + 0.05;
	} else if ( dbg == 10 ) {
		res = vec3f( ssrW );
	} else if ( dbg == 6 ) {
		res = vec3f( dbgPath * 0.02, 0.0, 0.0 );
	} else if ( dbg == 9 ) {
		let sceneDepthC = _waterSceneDepthAt( screenUV );
		let dz = - viewDepth( sceneDepthC );
		res = vec3f( sceneDepthC * 100.0, - dz * 0.02, - posV.z * 0.02 );
	} else if ( dbg == 8 ) {
		res = vec3f( 0.0, vDepth * 0.02, 0.0 );
	} else if ( dbg == 7 ) {
		res = dbgScene;
	} else if ( dbg == 13 ) {
		res = dbgRefr;
	} else if ( dbg == 12 ) {
		// green: the refraction image, red: the opaque copy (nothing below the water there in the image)
		res = dbgSrc;
	} else if ( dbg == 11 ) {
		// surf foam sources: whitewater of the breaking wave (r), foam carried by the shore sim (g), clear plunging face (b)
		res = vec3f( in.vs.vShoreFoam, simState.x, in.vs.vSurfMask.x );
	} else if ( dbg == 5 ) {
		res = vec3f( fract( lagXZ.x * 0.1 ), fract( vHeight ), fract( lagXZ.y * 0.1 ) );
	}
	r.color = vec4f( res, 1.0 );
	// camera velocity for TAA (default: static), plus the water mask (SceneRenderer) for the
	// underwater pass: whether the visible surface is seen from below
	r.mask = vec4f( seenFromBelow, 1.0, 0.0, 1.0 );
`;

	}

}

// helpers the output snippet calls (module-level so they sit outside the material functions)
const RG = REFRACTION_GUARD;
const _g6 = ( v ) => v.toFixed( 6 );
const WATER_HELPERS = /* wgsl */`
// a refracted sample is usable when it lies this far behind the water surface (view depth, m): objects in
// front of it (the hull you stand in, pier piles) are rejected
const WATER_BEHIND: f32 = 0.05;
// screen NDC -> uv in the refraction image, which extends past the screen (RefractionPass guard band)
fn _waterRefrUV( ndc: vec2f ) -> vec2f {
	let n = ( ndc - vec2f( ${ _g6( RG.cx ) }, ${ _g6( RG.cy ) } ) ) / vec2f( ${ _g6( RG.sx ) }, ${ _g6( RG.sy ) } );
	return clamp( vec2f( n.x * 0.5 + 0.5, 0.5 - n.y * 0.5 ), vec2f( 0.0005 ), vec2f( 0.9995 ) );
}
fn _waterDGGX( NdH: f32, a2: f32 ) -> f32 {
	let d = NdH * NdH * ( a2 - 1.0 ) + 1.0;
	return a2 / ( d * d * PI );
}
fn _waterVSmithGGX( NdL: f32, NdV: f32, a2: f32 ) -> f32 {
	let gv = NdL * sqrt( NdV * NdV * ( 1.0 - a2 ) + a2 );
	let gl = NdV * sqrt( NdL * NdL * ( 1.0 - a2 ) + a2 );
	return 0.5 / max( gv + gl, 1e-5 );
}
// depth via exact texel loads (float depth textures + filtering samplers are unreliable)
fn _waterSceneDepthAt( uv: vec2f ) -> f32 {
	let size = vec2f( textureDimensions( waterSceneDepth ) );
	let p = vec2i( clamp( uv, vec2f( 0.0 ), vec2f( 0.9999 ) ) * size );
	return textureLoad( waterSceneDepth, p, 0 ).x;
}
// linear view Z of the opaque scene for the reflection march (half float copy: the march is
// bandwidth bound and its thickness tests allow centimetres)
fn _waterSceneZAt( uv: vec2f ) -> f32 {
#if WATER_DEPTH_HALF
	let size = vec2f( textureDimensions( waterSceneDepthHalf ) );
	return - viewDepth( textureLoad( waterSceneDepthHalf, vec2i( clamp( uv, vec2f( 0.0 ), vec2f( 0.9999 ) ) * size ), 0 ).x );
#else
	return - viewDepth( _waterSceneDepthAt( uv ) );
#endif
}
fn _waterProject( p: vec3f ) -> vec2f {
	let clip = frame.proj * vec4f( p, 1.0 );
	let ndc = clip.xy / max( clip.w, 1e-4 );
	return vec2f( ndc.x * 0.5 + 0.5, ndc.y * -0.5 + 0.5 );
}

// --------------------------------------------------------------- screen-space reflection
// March the reflected ray through the opaque depth copy (view space, geometric steps, then a
// short bisection). Returns ( color, weight ): weight fades at screen edges, for rays heading
// back toward the camera and at the end of the search range.
// y0, ry: world height of the start and the ray's rise per metre. A hit beyond 260 m, or below the
// water on a descending ray, is weighted 0, so the march stops once the last miss is there.
fn _waterSSR( posV: vec3f, Rv: vec3f, y0: f32, ry: f32, pixel: vec2f ) -> vec4f {
	var hit = false;
	// steps grow with the distance: far away the first ones would all land in the same pixel
	let stepScale = max( - posV.z / 55.0, 1.0 );
	let jit = interleavedGradientNoise( pixel ) * 0.5 + 0.75;
	var t = 0.18 * stepScale * jit;
	var dt = 0.42 * stepScale;
	var prevT = 0.0;
	for ( var i = 0; i < 7; i++ ) {
		prevT = t;
		if ( prevT >= 260.0 || ( ry <= 0.0 && y0 + ry * prevT < frame.seaLevel - 0.2 ) ) { break; }
		t += dt;
		dt *= 2.0;
		let p = posV + Rv * t;
		let uv = _waterProject( p );
		if ( uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 || p.z > -0.1 ) { break; }
		let sz = _waterSceneZAt( uv );
		// behind the visible surface, within a thickness covering the last step
		if ( p.z < sz && sz - p.z < max( dt * 1.35, max( t * 0.09, 0.35 ) ) ) {
			hit = true;
			break;
		}
	}

	var color = vec3f( 0.0 );
	var weight = 0.0;
	if ( hit ) {
		// refine between the last miss and the hit
		var a = prevT; var b = t;
		for ( var k = 0; k < 2; k++ ) {
			let m = ( a + b ) * 0.5;
			let p = posV + Rv * m;
			let behind = p.z < _waterSceneZAt( _waterProject( p ) );
			b = select( b, m, behind );
			a = select( m, a, behind );
		}
		let hitT = b;
		let hitV = posV + Rv * b;
		let uv = _waterProject( hitV );
		// after refining, the ray must really touch the surface there (a ray that only passed far
		// behind a thin or distant object is a false hit)
		let gap = abs( _waterSceneZAt( uv ) - hitV.z );
		let touch = smoothstep( max( b * 0.04, 0.4 ), max( b * 0.02, 0.2 ), gap );
		// anything under the surface (seabed seen through the water, submerged hull) is not
		// visible to a reflected ray: those rays run into the next wave instead
		let hitY = ( frame.invView * vec4f( hitV, 1.0 ) ).y;
		color = textureSampleLevel( waterSceneColor, smpLinearClamp, uv, 0.0 ).rgb;
		let edge = smoothstep( 0.0, 0.06, uv.x ) * smoothstep( 1.0, 0.94, uv.x ) * smoothstep( 0.0, 0.06, uv.y ) * smoothstep( 1.0, 0.94, uv.y );
		let facing = smoothstep( 0.5, 0.1, Rv.z ); // rays toward the camera leave the screen
		weight = edge * facing * touch * smoothstep( 260.0, 120.0, hitT ) * smoothstep( frame.seaLevel - 0.15, frame.seaLevel + 0.35, hitY );
	}
	return vec4f( color, weight );
}

// --------------------------------------------------------------- floating algae (swamp water)
// Value noise on an integer lattice. The hash is whole-number arithmetic, exact on every GPU: the former
// fract( sin( dot ) ) hash lost its precision on phones, where two cells no longer agreed on the corner they share
// and the pattern broke into hard-edged squares. The lattice wraps every "per" cells, chosen so that the pattern
// repeats every 256 m: it stays where it is when the floating origin moves by its 256 m steps.
fn _algaeHash( c: vec2i, per: i32 ) -> f32 {
	let w = vec2u( ( ( c % vec2i( per ) ) + vec2i( per ) ) % vec2i( per ) );
	var h = w.x * 0x9E3779B1u + w.y * 0x85EBCA6Bu + u32( per ) * 0xC2B2AE35u;
	h ^= h >> 15u;
	h *= 0x2C1B3C6Du;
	h ^= h >> 12u;
	h *= 0x297A2D39u;
	h ^= h >> 15u;
	return f32( h >> 8u ) * ( 1.0 / 16777216.0 );
}
// (quintic fade: no creases along the lattice lines)
fn _algaeNoise( p: vec2f, per: i32 ) -> f32 {
	let i = vec2i( floor( p ) );
	let f = fract( p );
	let u = f * f * f * ( f * ( f * 6.0 - 15.0 ) + 10.0 );
	let a = _algaeHash( i, per );
	let b = _algaeHash( i + vec2i( 1, 0 ), per );
	let c = _algaeHash( i + vec2i( 0, 1 ), per );
	let d = _algaeHash( i + vec2i( 1, 1 ), per );
	return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}
`;

// (the helpers read the material's scene-copy bindings waterSceneDepth / waterSceneColor: same shader)
const waterHelpersModule = new ShaderModule( { name: 'waterHelpers', deps: [ commonModule ], code: WATER_HELPERS } );
