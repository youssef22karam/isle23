// The water itself, seen from inside it: the last pass of the frame.
//
// Above the surface this is the plain presentation it replaces (exposure, filmic curve, gamma). With the eye under
// water every pixel is also seen through the water between it and the eye:
//
//   - what is seen fades with distance by the water's own absorption and scattering (Beer-Lambert), so a lake
//     goes teal and stays clear for metres, a river turns olive and closes in, a marsh is tea-brown and near;
//   - the water glows with the light scattered into the line of sight: sunlight and skylight that reached each
//     depth along it. Solved in closed form along the ray, so it is brighter looking up than down and strongly
//     forward-peaked round the sun (the bright patch overhead where the sun stands);
//   - shafts of sun stand in the water: a short march along the ray gathers light from the bright net drifting on the
//     surface, each traced back up the refracted sun ray to where it came in, and cut off where the sun's shadow
//     map says a bank or a hull stands in the way;
//   - the eye adapts as it goes down (gain), the view wavers a little, and its rim darkens as in a mask.
//
// The optics are those of the water the eye is in, handed in every frame (Freshwater.js).
import { Vector3 } from '../engine/index.js';
import { UniformBlock, FullscreenPass, shadowModule } from '../engine/webgpu.js';
const PRESENT_WGSL = /* wgsl */`
// The net of light the ripples draw on the surface, which the shafts are cut from: bright along its seams and
// brightest where two cross, so the shafts stand as curtains and columns rather than blobs; it wanders and
// breathes at the pace of the net on the bed below (FreshLight.js), as the kelp forest's shafts did with theirs.
fn uwShaftField( e: vec2f ) -> f32 {
	let t = frame.time * 0.42;
	let w = e + vec2f( sin( e.y * 0.83 + t * 0.9 ), cos( e.x * 0.71 - t * 0.8 ) ) * 0.9;
	let a = 1.0 - abs( sin( w.x * 1.05 + t * 0.6 ) );
	let b = 1.0 - abs( sin( w.y * 1.21 - t * 0.5 + sin( w.x * 0.47 ) * 1.3 ) );
	let a2 = a * a;
	let b2 = b * b;
	let breathe = 0.6 + 0.4 * sin( e.x * 0.23 + t * 0.7 ) * sin( e.y * 0.19 - t * 0.6 );
	return ( a2 * a2 * a2 + b2 * b2 * b2 ) * breathe * 3.6;
}
fn fragment( in: FSIn ) -> vec4f {
	let k = uwView.amount;
	var c = textureLoad( sceneColor, vec2i( in.pos.xy ), 0 ).rgb;
	if ( k > 0.002 ) {
		let dim = vec2f( textureDimensions( sceneColor ) );
		// subtle water waver (extra crisp and clear in the open sea)
		let wobAmp = mix( 0.0012, 0.00032, uwView.seaShare );
		let wob = vec2f( sin( in.uv.y * 31.0 + frame.time * 1.3 ), cos( in.uv.x * 27.0 + frame.time * 1.1 ) ) * ( wobAmp * k );
		let suv = clamp( in.uv + wob, vec2f( 0.0 ), vec2f( 1.0 ) );
		let spx = vec2i( clamp( suv * dim, vec2f( 0.0 ), dim - 1.0 ) );
		let seen = textureLoad( sceneColor, spx, 0 ).rgb;
		let d = textureLoad( sceneDepth, spx, 0 );
		let V = viewRay( suv );
		var dist = 400.0;
		if ( d > 0.0 ) { dist = distance( worldFromDepth( suv, d ), frame.cameraPos ); }
		let sigT = uwView.sigA + uwView.sigS;
		// how fast daylight dies with depth (the diffuse attenuation): absorption, and a part of the scattering
		let Kd = uwView.sigA + uwView.sigS * 0.35;
		let camD = max( uwView.camDepth, 0.0 );
		let effCamD = mix( camD, min( camD, 26.0 ), uwView.seaShare );
		// the water ends at the surface: beyond it the line of sight is in air
		var reach = dist;
		if ( V.y > 0.002 ) { reach = min( reach, camD / V.y + 0.02 ); }
		// light scattered into the line of sight
		let Ls = refract( - frame.sunDir, vec3f( 0.0, 1.0, 0.0 ), 1.0 / 1.333 );   // the sun's way down through the water
		let sunUp = max( frame.sunDir.y, 0.0 );
		let sunE = frame.sunColor * ( sunUp * 0.9 );
		let skyE = frame.skyIrradiance * PI;
		// scattering in water throws light mostly forward: bright looking up the sun's ray, dim looking down it
		let g = 0.72;
		let hg = ( 1.0 - g * g ) / ( 4.0 * PI * pow( max( 1.0 + g * g - 2.0 * g * dot( V, - Ls ), 1e-3 ), 1.5 ) );
		let iso = 1.0 / ( 4.0 * PI );
		let a = max( sigT - Kd * V.y, vec3f( 0.008 ) );
		let column = exp( - Kd * effCamD ) * ( vec3f( 1.0 ) - exp( - a * min( reach, 220.0 ) ) ) / a;
		var scat = uwView.sigS * column * ( skyE * iso + sunE * ( iso * 0.5 + hg * 0.5 ) ) * uwView.glow;
		// shafts of sun standing in the water
		if ( uwView.shafts > 0.0 && sunUp > 0.05 ) {
			let n = i32( uwView.steps );
			let maxShaftDist = mix( 16.0, 32.0, uwView.seaShare );
			let dt = min( reach, maxShaftDist ) / f32( n );
			let jit = interleavedGradientNoise( in.pos.xy );
			let fall = max( - Ls.y, 0.2 );
			var beam = vec3f( 0.0 );
			for ( var i = 0; i < n; i++ ) {
				let t = ( f32( i ) + jit ) * dt;
				let z = camD - V.y * t;                          // how deep this point of the line of sight lies
				if ( z > 0.0 ) {
					let P = frame.cameraPos + V * t;
					let zEff = mix( z, min( z, 22.0 ), uwView.seaShare );
					// where its sunlight came in through the surface
					let e = P.xz - Ls.xz * ( zEff / fall );
					let lit = mix( sunShadowHard( vec3f( e.x, P.y + z + 0.05, e.y ) ), 1.0, uwView.seaShare * 0.75 );
					beam += exp( - Kd * ( zEff / fall ) - sigT * t ) * ( uwShaftField( e * 0.85 ) * lit * dt );
				}
			}
			scat += sunE * uwView.sigS * beam * ( ( hg * 0.72 + iso * 0.28 ) * uwView.shafts * uwView.glow );
		}
		c = mix( c, ( seen * exp( - sigT * min( reach, 240.0 ) ) + scat ) * uwView.gain, k );
	}
	// Brooding wetland dread atmosphere above water: creeping ground-hugging marsh mist,
	// pale eerie overcast horizon behind dark cypress/mangrove silhouettes, and moody gloom grading.
	let dread = uwView.dread * ( 1.0 - k );
	if ( dread > 0.002 ) {
		let d = textureLoad( sceneDepth, vec2i( in.pos.xy ), 0 );
		let V = viewRay( in.uv );
		// Mist colour tracks daylight so dusk/night stay eerie and dark while day turns cold misty marsh-grey
		let horLum = max( dot( frame.horizonColor, vec3f( 0.2126, 0.7152, 0.0722 ) ), 0.02 );
		let dayMist = vec3f( 0.48, 0.53, 0.49 ) * clamp( horLum * 1.15, 0.04, 1.35 );
		let mistCol = mix( dayMist, frame.horizonColor * vec3f( 0.78, 0.86, 0.8 ), 0.28 );
		if ( d > 0.0 ) {
			let wp = worldFromDepth( in.uv, d );
			let dist = distance( wp, frame.cameraPos );
			let above = max( wp.y - frame.seaLevel, 0.0 );
			let lowBand = exp( - above * 0.14 );
			// Slow drifting cold mist wisps hovering just above the blackwater and tangled mangrove roots
			let wisp = 0.72 + 0.28 * sin( wp.x * 0.062 + frame.time * 0.15 + sin( wp.z * 0.041 ) * 1.6 ) * cos( wp.z * 0.055 - frame.time * 0.12 );
			let lowMist = exp( - above * 0.45 ) * wisp;
			let fogDens = ( 0.0068 + 0.0075 * lowBand + 0.0085 * lowMist ) * dread;
			let fogAmt = clamp( ( 1.0 - exp( - dist * fogDens ) ) * ( 0.88 * dread ), 0.0, 0.92 );
			// Slightly cooler, darker fog right near the water surface; paler eerie mist higher up
			let fogTone = mix( mistCol, mistCol * vec3f( 0.72, 0.78, 0.72 ), lowMist * 0.35 );
			c = mix( c, fogTone, fogAmt );
		} else {
			// Mute harsh blue sky into a pale, haunting overcast wetland mist near the horizon
			let horizonVeil = exp( - max( V.y, 0.0 ) * 4.8 ) * 0.84 * dread;
			let overcastPall = 0.38 * dread;
			c = mix( c, mistCol * 1.05, clamp( max( horizonVeil, overcastPall ), 0.0, 0.9 ) );
		}
		// Subtle dread mood grade: desaturate bright cartoon greens, cool damp shadows, slightly dim glare
		let lum = dot( c, vec3f( 0.2126, 0.7152, 0.0722 ) );
		let graded = mix( c, vec3f( lum ), 0.24 * dread ) * mix( vec3f( 1.0 ), vec3f( 0.86, 0.92, 0.88 ), dread );
		c = mix( c, graded, dread );
	}
	c *= frame.exposure;
	c = clamp( ( c * ( 2.51 * c + 0.03 ) ) / ( c * ( 2.43 * c + 0.59 ) + 0.14 ), vec3f( 0.0 ), vec3f( 1.0 ) );
	// Mask vignette underwater, and subtle claustrophobic dread vignette inside the wetlands
	let rimDist = smoothstep( 0.42, 0.92, distance( in.uv, vec2f( 0.5 ) ) );
	let vigStrength = mix( 0.38, 0.16, uwView.seaShare );
	c *= 1.0 - ( k * vigStrength + dread * 0.24 ) * rimDist;
	return vec4f( pow( c, vec3f( 1.0 / 2.2 ) ), 1.0 );
}
`;
export class UnderwaterView {
	// steps: how many points along each line of sight the shafts are gathered from
	constructor( { sceneRenderer, steps = 14 } ) {
		this.params = new UniformBlock( 'UwView', {
			sigA: [ 'vec3f', new Vector3( 0.42, 0.075, 0.035 ) ], // absorption, per metre
			amount: [ 'f32', 0 ], // 0 above water, 1 under it
			sigS: [ 'vec3f', new Vector3( 0.012, 0.018, 0.024 ) ], // scattering, per metre
			camDepth: [ 'f32', 0 ], // metres of water over the eye
			glow: [ 'f32', 3 ], // how much brighter than single scattering alone the water glows
			shafts: [ 'f32', 1.3 ],
			gain: [ 'f32', 1 ], // the eye's adaptation
			steps: [ 'f32', steps ],
			dread: [ 'f32', 0 ], // 0..1 brooding wetland atmosphere
			seaShare: [ 'f32', 1 ], // 1 in open sea, 0 in inland freshwater
		}, { label: 'underwater view' } );
		this.present = new FullscreenPass( {
			label: 'present',
			colorFormats: [ navigator.gpu.getPreferredCanvasFormat() ],
			modules: [ shadowModule ],
			bindings: {
				uwView: { uniform: this.params },
				sceneColor: { texture: () => sceneRenderer.sceneRT.texture },
				sceneDepth: { texture: () => sceneRenderer.sceneRT.depthTexture },
			},
			code: PRESENT_WGSL,
		} );
		this.amount = 0;
		this.gain = 1;
	}
	// under: the eye is below the surface. depth: metres of water over it. sigA, sigS: [ r, g, b ] per metre.
	update( dt, { under, depth, sigA, sigS, glow, shafts, dread = 0, seaShare = 1 } ) {
		const F = this.params.fields;
		// going under and coming up are quick, not instant: the surface washes over the eye
		this.amount += ( ( under ? 1 : 0 ) - this.amount ) * ( 1 - Math.exp( - dt * 14 ) );
		if ( this.amount < 0.001 && ! under ) this.amount = 0;
		F.amount.value = this.amount;
		F.sigA.value.set( sigA[ 0 ], sigA[ 1 ], sigA[ 2 ] );
		F.sigS.value.set( sigS[ 0 ], sigS[ 1 ], sigS[ 2 ] );
		F.camDepth.value = depth;
		F.glow.value = glow;
		F.shafts.value = shafts;
		F.dread.value = dread;
		F.seaShare.value = seaShare;
		// the eye opens as the light goes in freshwater; in the sea seakelp2 shaders maintain balanced depth-adapted radiance
		let left = 0;
		const lum = [ 0.2126, 0.7152, 0.0722 ];
		for ( let i = 0; i < 3; i ++ ) left += lum[ i ] * Math.exp( - ( sigA[ i ] + sigS[ i ] * 0.35 ) * depth );
		const freshWant = Math.min( 3.4, Math.max( 1, Math.pow( Math.max( left, 1e-4 ), - 0.55 ) ) );
		const want = under ? freshWant * ( 1 - seaShare ) + 1.06 * seaShare : 1;
		this.gain += ( want - this.gain ) * ( 1 - Math.exp( - dt * 1.6 ) );
		F.gain.value = this.gain;
	}
}
