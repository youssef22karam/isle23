// How the island's plants are drawn: one material for every tree2 plant (trees, shrubs, wetland plants, set
// dressing) and one for the GPU grass — both lit by the scene's own lighting (sun + sky, cascaded shadows, cloud
// shadows, hill shadow, ground bounce), so a palm stands in the same light as the sand under it.
//
// The plant vertex stage is tree2's vegMaterial: instances are root + scale + rotation, the wind bends each plant
// by its per-vertex sway (metres at full wind, growing with height), a travelling gust noise and a fast flutter of
// the leaves; the cards are alpha-tested against tree2's leaf atlas, whose red channel gives each leaf its tone.
// Instances shrink away over the last fifth of their species' draw distance, and the ones thinned out of the far
// haze grow back in one by one as the eye comes nearer (each at its own distance).
//
// The distance LOD's far band is cross-plane imposters (Imposter.js; uv.x >= 1.5 marks their vertices): their colour,
// coverage, lighting normal, ambient occlusion and foliage share come from the imposter atlases baked from each
// plant's full model, the normal turned by the plant's own rotation - lit exactly as the 3D plant it stands in for.
//
// Levels of detail hand over through a cross-fade, plant by plant: Flora.js sends a plant inside a hand-over to both
// levels, and here each is drawn through the complement of the other's static 4x4 screen-door, so between them every
// pixel of the plant is drawn exactly once all the way through - no hole, no doubled leaf, no pop. Every plant goes
// through it a little sooner or later than its neighbours (8 % of its distance either way: Flora.js' LOD_JITTER),
// so no ring of change sweeps the forest. Shadows do not dither: in the shadow passes a plant is cast by one level
// at a time, switching mid-way.
//
// The grass is tree2's: tufts on a wrapped grid that follows the eye, rooted on the terrain and thinned by the very
// masks the ground is painted with (no grass on the beach sand, the bare rock or under water; thinner on the jungle
// floor), coloured from the ground's own meadow tones so blade and soil meet seamlessly.
import { Vector2, Vector3 } from '../engine/index.js';
import { ShaderModule, UniformBlock, Material, commonModule } from '../engine/webgpu.js';
import { srgb } from '../world/terrain/TerrainShading.js';
import { floraAtlas } from './atlas.js';

export const FLORA_WGSL = /* wgsl */`
fn floraQuat( q: vec4f, v: vec3f ) -> vec3f {
	let t = 2.0 * cross( q.xyz, v );
	return v + q.w * t + cross( q.xyz, t );
}
// integer lattice hash in [0, 1) (exactly the JS floraHash in Flora.js)
fn floraHash( x: i32, z: i32, s: u32 ) -> f32 {
	var h = bitcast<u32>( x ) * 374761393u + bitcast<u32>( z ) * 668265263u + s * 1274126177u;
	h = ( h ^ ( h >> 13u ) ) * 1274126177u;
	h = h ^ ( h >> 16u );
	return f32( h ) * ( 1.0 / 4294967296.0 );
}
fn floraNoise( p: vec2f, s: u32 ) -> f32 {
	let i = floor( p );
	let f = p - i;
	let u = f * f * ( 3.0 - 2.0 * f );
	let xi = i32( i.x );
	let zi = i32( i.y );
	let a = floraHash( xi, zi, s );
	let b = floraHash( xi + 1, zi, s );
	let c = floraHash( xi, zi + 1, s );
	let d = floraHash( xi + 1, zi + 1, s );
	return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}
// Static Bayer 4x4 threshold in (0, 1) for clean, non-flickering near-camera foliage transparency
fn floraBayer4( pixel: vec2f ) -> f32 {
	let p = vec2u( pixel );
	let x0 = p.x & 1u; let x1 = ( p.x >> 1u ) & 1u;
	let y0 = p.y & 1u; let y1 = ( p.y >> 1u ) & 1u;
	let v = ( ( x0 ^ y0 ) << 3u ) | ( y0 << 2u ) | ( ( x1 ^ y1 ) << 1u ) | y1;
	return ( f32( v ) + 0.5 ) / 16.0;
}
// octahedral normal decoding (Imposter.js' octEncode)
fn floraOct( e: vec2f ) -> vec3f {
	let f = e * 2.0 - 1.0;
	var n = vec3f( f.x, 1.0 - abs( f.x ) - abs( f.y ), f.y );
	let t = max( -n.y, 0.0 );
	n.x += select( t, -t, n.x >= 0.0 );
	n.z += select( t, -t, n.z >= 0.0 );
	return normalize( n );
}
// tree2's plant wind for an instance rooted at xz (virtual coordinates): x = sway (-1.5 .. 1.5), y = gust gain
fn floraWind( root: vec2f, t: f32 ) -> vec2f {
	let ph = root.x * 0.13 + root.y * 0.17;
	let np = root * 0.016 + vec2f( t * 0.044, t * 0.031 );
	let nr = floraNoise( np, 7u );
	let ng = floraNoise( np + vec2f( 17.3, 5.1 ), 11u );
	let sway = ( sin( t * 1.1 + ph ) + 0.6 * sin( t * 1.9 + ph * 1.7 ) ) * 0.45 + ( ng - 0.5 ) * 1.6;
	return vec2f( sway, 0.4 + nr );
}
`;

export function createFloraParams() {

	return new UniformBlock( 'FloraParams', {
		eye: [ 'vec3f', new Vector3() ], // the main camera (also in the shadow passes: fades must agree)
		wind: [ 'f32', 1 ], // wind gain (from the scene's wind speed)
		offset: [ 'vec2f', new Vector2() ], // the floating origin (mod 8192): noise runs in virtual coordinates
		folAlbedo: [ 'f32', 0.36 ], // tree2's palette is authored for its own tonemapper: calibrated to this scene's ground
		woodAlbedo: [ 'f32', 0.8 ],
		grassDensity: [ 'f32', 1 ],
		night: [ 'f32', 0 ],
	}, { label: 'flora' } );

}

export function createFloraModule( params, imposters ) {

	return new ShaderModule( {
		name: 'floraShared',
		deps: [ commonModule ],
		uniforms: params,
		uniformName: 'flora',
		code: FLORA_WGSL,
		bindings: {
			floraAtlas: { texture: floraAtlas() },
			floraImpColor: { texture: imposters.color },
			floraImpNormal: { texture: imposters.normal },
		},
	} );

}

const PLANT_VERTEX = /* wgsl */`
	let root = v.aPosScale.xyz;
	let sY = v.aPosScale.w;
	// (a negative width: sent down from a nearer level whose budget was full - drawn whole, whatever its distance)
	let forced = v.aColorScale.w < 0.0;
	let sXZ = abs( v.aColorScale.w );
	let dist = distance( flora.eye.xz, root.xz );
	let fadeFar = draw.params.y;
	// two random numbers of the plant's own: the same in every level of detail and wherever the floating origin is
	let rnd = fract( dot( v.aQuat, vec4f( 17.13, 31.71, 47.37, 61.93 ) ) + v.aColorScale.g * 91.17 );
	let rnd2 = fract( rnd * 7.31 + v.aColorScale.r * 53.9 );
	// the far haze is thinned plant by plant: each comes back at its own distance, growing in
	let keep = ( 1.0 - draw.params2.w * smoothstep( fadeFar * 0.4, fadeFar, dist ) ) * 1.08;
	let fade = ( 1.0 - smoothstep( fadeFar * 0.8, fadeFar, dist ) ) * smoothstep( rnd, rnd + 0.08, keep );
	// the hand-over between levels of detail: x = how far this level has faded in, y = how far it has not yet faded
	// out (LOD_BAND, LOD_BAND_MIN and LOD_JITTER of Flora.js, which routes the plants with the same numbers)
	let jd = dist * ( 0.92 + 0.16 * rnd2 );
	let lodIn = draw.params.w;
	let lodOut = draw.params2.x;
	var lod = vec2f( 1.0 );
	if ( lodIn > 0.0 && ! forced ) {
		let w = max( 2.5, lodIn * draw.params2.y );
		lod.x = smoothstep( lodIn - w, lodIn + w, jd );
	}
	if ( lodOut < 90000.0 ) {
		let w = max( 2.5, lodOut * draw.params2.y );
		lod.y = 1.0 - smoothstep( lodOut - w, lodOut + w, jd );
	}
#if PASS_DEPTH
	// shadows: one level casts at a time (the farthest level is only drawn in the far cascade, which it casts whole)
	lod = vec2f( select( step( 0.5, lod.x ), 1.0, draw.params2.z > 1.5 ), step( 0.5, lod.y ) );
#endif
	o.vLod = lod;
	if ( fade <= 0.002 || min( lod.x, lod.y ) <= 0.002 ) {
		v.useWorld = true;
		v.worldPos = vec3f( root.x, -9999.0, root.z );
		v.worldNormal = vec3f( 0.0, 1.0, 0.0 );
		o.vCol = vec3f( 0.0 );
		o.vMisc = vec4f( 0.0 );
		o.vQuat = vec4f( 0.0, 0.0, 0.0, 1.0 );
		return;
	}
	o.vQuat = v.aQuat;
	let sc = vec3f( sXZ, sY, sXZ ) * fade;
	var wp = root + floraQuat( v.aQuat, v.position * sc );
	// wind: sway grows with height (aData.x, metres at full wind), gusts travel across the island, leaves flutter nearby
	let t = frame.time;
	let gain = flora.wind * sXZ * fade;
	if ( dist < 140.0 ) {
		let w = floraWind( root.xz + flora.offset, t );
		let flut = select( 0.0, sin( t * 3.4 + wp.x * 1.3 + wp.y * 2.1 + wp.z * 1.1 ) * v.aData.y, dist < 85.0 );
		let push = ( w.x * v.aData.x * w.y + flut ) * gain;
		wp.x += frame.windDir.x * push;
		wp.z += frame.windDir.y * push;
		wp.y += flut * 0.4 * gain;
	} else {
		let sway = sin( t * 1.1 + root.x * 0.13 + root.z * 0.17 ) * 0.45 * v.aData.x * gain;
		wp.x += frame.windDir.x * sway;
		wp.z += frame.windDir.y * sway;
	}
	v.useWorld = true;
	v.worldPos = wp;
	v.worldNormal = normalize( floraQuat( v.aQuat, v.normal ) );
	o.vCol = v.color.rgb * v.aColorScale.rgb;
	// draw.params.z = 1.0 for palms (never faded near the camera); v.aData.z = foliage flag (0 for trunks/wood/rocks)
	o.vMisc = vec4f( v.aData.z, v.aData.w, dist, draw.params.z );
`;

const PLANT_SURFACE = /* wgsl */`
	let raw = in.uv;
	// u >= 1.5: a cross-plane imposter (its atlas coordinates offset by 2)
	let imp = raw.x > 1.5;
	let textured = raw.x >= 0.0 && ! imp;
	// tree2's uvs follow three's flipped-canvas convention (v = 0 at the bottom of the painting)
	let tuv = vec2f( clamp( raw.x, 0.0, 1.0 ), 1.0 - clamp( raw.y, 0.0, 1.0 ) );
	let tx = textureSample( floraAtlas, smpAnisoClamp, tuv );
	// the imposter atlases are read with explicit gradients (taken here, in uniform control flow)
	let iuv = raw - vec2f( 2.0 );
	let iDx = dpdx( iuv );
	let iDy = dpdy( iuv );
	let dist = in.vs.vMisc.z;
	var fol = in.vs.vMisc.x;
	var ao = in.vs.vMisc.y;
	let noCamFade = in.vs.vMisc.w;
	// the mips thin the leaves out: keep the coverage with distance (tree2)
	let boost = 1.0 + smoothstep( 30.0, 260.0, dist ) * 1.3;
	var alpha = select( 1.0, tx.a * boost, textured );
	let tone = select( 1.0, mix( 0.62, 1.1, tx.r ), textured );
	var alb = in.vs.vCol * tone * mix( flora.woodAlbedo, flora.folAlbedo, fol );
	// tree2's lighting normals (puffy canopy blobs, up-turned fronds), not flipped toward the viewer
	var nrm = normalize( in.vs.normal );
	if ( imp ) {
		let ic = textureSampleGrad( floraImpColor, smpAnisoClamp, iuv, iDx, iDy );
		let inr = textureSampleGrad( floraImpNormal, smpAnisoClamp, iuv, iDx, iDy );
		alpha = ic.a * ( 1.0 + smoothstep( 60.0, 420.0, dist ) * 0.9 );
		alb = ic.rgb * ic.rgb * in.vs.vCol * ( flora.folAlbedo / 0.36 );
		fol = inr.a;
		ao = inr.b;
		nrm = normalize( floraQuat( in.vs.vQuat, floraOct( inr.rg ) ) );
	}
	// the hand-over between two levels of detail: this one through its share of the screen-door, the other through the rest
	let lod = in.vs.vLod;
	if ( lod.x < 0.999 || lod.y < 0.999 ) {
		let door = floraBayer4( in.pixel );
		if ( ( lod.x < 0.999 && door >= lod.x ) || ( lod.y < 0.999 && door < 1.0 - lod.y ) ) { alpha = 0.0; }
	}
	// Make foliage too close to the camera smoothly transparent (screen-door Bayer 4x4),
	// EXCEPT trunks / branches / roots / logs / snags (fol < 0.5) and palms (noCamFade > 0.5)
	if ( fol > 0.5 && noCamFade < 0.5 && ! imp ) {
		let camDist = distance( in.P, frame.cameraPos );
		if ( camDist < 2.6 ) {
			let nearFade = smoothstep( 0.45, 2.55, camDist );
			if ( nearFade <= 0.01 || floraBayer4( in.pixel ) >= nearFade ) { alpha = 0.0; }
			else if ( textured ) { alpha *= mix( 0.55, 1.0, nearFade ); }
		}
	}
	s.alpha = alpha;
	s.albedo = alb;
	s.normal = nrm;
	s.roughness = mix( 0.9, 0.6, fol );
	s.specularIntensity = mix( 0.5, 0.85, fol );
	// light through the leaves: warm green glow on the shaded side of a canopy and in back-lit fronds
	s.translucency = alb * vec3f( 0.95, 1.0, 0.55 ) * 0.2 * fol;
	s.ao = ao;
`;

const PLANT_SHADOW = /* wgsl */`
	let raw = in.uv;
	if ( raw.x > 1.5 ) { return textureSampleLevel( floraImpColor, smpLinearClamp, raw - vec2f( 2.0 ), 1.0 ).a * 1.4 >= 0.4; }
	if ( raw.x < 0.0 ) { return true; }
	let tuv = vec2f( clamp( raw.x, 0.0, 1.0 ), 1.0 - clamp( raw.y, 0.0, 1.0 ) );
	return textureSampleLevel( floraAtlas, smpLinearClamp, tuv, 2.0 ).a * 1.6 >= 0.4;
`;

export function createPlantMaterial( module, terrainGPU ) {

	const modules = [ module ];
	if ( terrainGPU && terrainGPU.sunModulationModule ) modules.push( terrainGPU.sunModulationModule );
	const mat = new Material( {
		name: 'FloraPlants',
		side: 'double',
		vertexColors: true,
		roughness: 0.75,
		alphaTest: 0.4,
		modules,
		attributes: { aData: 'vec4f', aPosScale: 'vec4f', aQuat: 'vec4f', aColorScale: 'vec4f' },
		varyings: { vCol: 'vec3f', vMisc: 'vec4f', vLod: 'vec2f', vQuat: 'vec4f' },
		vertex: PLANT_VERTEX,
		surface: PLANT_SURFACE,
		shadow: PLANT_SHADOW,
	} );
	// the long soft hill shadows of the low sun fall on the plants as they do on the ground
	if ( terrainGPU && terrainGPU.sunModulationModule ) mat.defines.MATERIAL_SUN_MODULATION = 1;
	return mat;

}

// ------------------------------------------------------------------------------------------------- grass

const S = srgb;
const GRASS_VERTEX = /* wgsl */`
	let E = draw.params.y;          // extent of the wrapped grid (m): a divisor of the 256 m origin step
	let bladeH = draw.params.z;
	let bladeW = draw.params.w;
	let fv = draw.params2;          // fade out start / end, fade in start / end
	let eye = flora.eye;
	let cell = vec2f( v.aOffset.x, v.aOffset.z ) * E;
	let wxz = cell + floor( ( eye.xz - cell ) / E + 0.5 ) * E;
	let dist = distance( wxz, eye.xz );
	let fade = ( 1.0 - smoothstep( fv.x, fv.y, dist ) ) * smoothstep( fv.z, fv.w, dist );
	// cheap rejection before any texture work: out of range, or well outside the view (left / right / behind)
	let cp = frame.viewProj * vec4f( wxz.x, eye.y - 1.0, wxz.y, 1.0 );
	let inView = cp.w > -2.0 && abs( cp.x ) < cp.w * 1.3 + 3.0;
	let keepIt = fade > 0.002 && ( inView || dist < 4.0 );
	var h = 0.0;
	var hgt = 0.0;
	var base = vec3f( 0.0 );
	var tip = vec3f( 0.0 );
	if ( keepIt ) {
		h = terrainHeightAt( wxz );
		let sp = terrainSplatLevel( wxz, 0.0 );
		let nr = terrainNormalRockLevel( wxz, 0.0 );
		let inl = terrainInland( wxz );
		let n = normalize( vec3f( nr.x, sqrt( max( 0.0025, 1.0 - dot( nr.xy, nr.xy ) ) ), nr.y ) );
		let slope = 1.0 - n.y;
		// the ground's own masks (world/terrain/ReliableSurface.js)
		let inlandSuppress = clamp( inl.w * 2.8 + inl.z * 3.5, 0.0, 1.0 );
		let beach = clamp( sp.x * ( 1.0 - smoothstep( 2.6, 8.8, h ) ) * ( 1.0 - inlandSuppress ), 0.0, 1.0 );
		let bare = clamp( nr.z * 0.88 + smoothstep( 0.21, 0.52, slope ) * 0.68, 0.0, 1.0 ) * ( 1.0 - clamp( inl.z * 1.4, 0.0, 0.85 ) );
		let broad = textureSampleLevel( terrainDetailTex, smpLinearRepeat, wxz / 176.0, 0.0 ).w;
		let pattern = textureSampleLevel( terrainDetailTex, smpLinearRepeat, wxz / 38.0 + 0.37, 0.0 ).y;
		let forestBand = clamp( smoothstep( 7.0, 48.0, h + ( broad - 0.5 ) * 22.0 ) + slope * 1.15 + sp.z * 0.42, 0.0, 1.0 );
		let vp = wxz + flora.offset;
		let clump = floraNoise( vp * 0.09, 3u );
		let patchN = floraNoise( vp * 0.018, 5u );
		var g = smoothstep( 0.14, 0.5, h ) * ( 1.0 - smoothstep( 0.1, 0.45, beach ) ) * ( 1.0 - smoothstep( 0.32, 0.7, bare ) );
		g *= mix( 1.0, 0.5, forestBand ) * mix( 0.5, 1.0, smoothstep( 0.22, 0.62, patchN ) );
		let keep = step( fract( v.aOffset.y * 13.7 ) * 0.85 + 0.08, g * flora.grassDensity );
		let r2 = v.aOffset.w;
		let marsh = clamp( inl.z * 1.6 + inl.w * 0.6, 0.0, 1.0 );
		hgt = bladeH * ( 0.55 + 0.9 * clump ) * ( 0.7 + 0.6 * r2 ) * mix( 0.6, 1.0, g ) * mix( 1.0, 1.55, marsh )
			* mix( 1.0, 0.65, smoothstep( 0.02, 0.25, beach ) ) * keep * fade;
		// colour: the ground's meadow at the root, livelier and sun-bleached toward the tips (tree2's tip tints)
		let meadowLush = mix( ${ S( 0.12, 0.22, 0.052 ) }, ${ S( 0.25, 0.35, 0.105 ) }, pattern );
		let meadowWarm = mix( meadowLush, ${ S( 0.39, 0.40, 0.155 ) }, smoothstep( 0.52, 0.84, broad * 0.65 + pattern * 0.35 ) * 0.55 );
		let litter = mix( ${ S( 0.075, 0.145, 0.042 ) }, ${ S( 0.175, 0.255, 0.078 ) }, broad );
		var ground = mix( meadowWarm, litter, forestBand * 0.6 );
		ground = mix( ground, ${ S( 0.055, 0.095, 0.032 ) }, marsh * 0.78 );
		let n1 = floraNoise( vp * 0.021 * 4.0, 9u );
		var tipT = mix( ${ S( 0.58, 0.82, 0.27 ) }, ${ S( 0.21, 0.58, 0.23 ) }, n1 ) * flora.folAlbedo;
		// Deepen grass blades inside wetlands into brooding dark swamp moss green
		let swampTip = mix( ${ S( 0.11, 0.22, 0.07 ) }, ${ S( 0.07, 0.17, 0.06 ) }, n1 ) * flora.folAlbedo;
		tipT = mix( tipT, swampTip, smoothstep( 0.08, 0.55, marsh ) );
		let tint = ( 0.82 + 0.36 * patchN ) * mix( 1.0, 0.68, marsh );
		base = ground * 0.7 * tint;
		tip = mix( ground * vec3f( 1.25, 1.45, 0.95 ), tipT, 0.55 ) * tint;
	}
	if ( hgt < 0.02 ) {
		v.useWorld = true;
		v.worldPos = vec3f( wxz.x, -9999.0, wxz.y );
		v.worldNormal = vec3f( 0.0, 1.0, 0.0 );
		o.vBase = vec3f( 0.0 );
		o.vTip = vec3f( 0.0 );
		o.vT = 0.0;
		o.vGN = vec3f( 0.0, 1.0, 0.0 );
		return;
	}
	let r1 = v.aOffset.y;
	let r2b = v.aOffset.w;
	let a = r1 * 6.2831853;
	let ca = cos( a );
	let sa = sin( a );
	let t = v.position.y;
	let wsc = bladeW * ( 0.8 + 0.5 * r2b ) * smoothstep( 0.0, 0.3, hgt / bladeH );
	var p = vec3f( ( ca * v.position.x - sa * v.position.z ) * wsc, t * hgt, ( sa * v.position.x + ca * v.position.z ) * wsc );
	// wind: a sine wave running down the wind, broken up by scrolling noise (tree2 / grass1)
	let wdir = frame.windDir;
	let tt = frame.time;
	let vp2 = wxz + flora.offset;
	let nzr = floraNoise( vp2 * 0.044 + vec2f( tt * 0.052, 0.0 ), 13u );
	let nzg = floraNoise( vp2 * 0.044 + vec2f( 7.7, tt * 0.052 ), 17u );
	let wave = sin( dot( wdir, vp2 ) * 0.45 + nzg * 5.5 + tt * 1.7 );
	let disp = wdir * ( wave * 0.16 + ( nzr - 0.35 ) * 0.55 ) * flora.wind * t * t * hgt;
	p.x += disp.x;
	p.z += disp.y;
	p.y -= length( disp ) * 0.3 * t;
	v.useWorld = true;
	v.worldPos = vec3f( wxz.x + p.x, h + p.y, wxz.y + p.z );
	v.worldNormal = vec3f( 0.0, 1.0, 0.0 );
	o.vBase = base;
	o.vTip = tip * ( 1.0 + wave * 0.06 * flora.wind );
	o.vT = t;
	o.vGN = normalize( vec3f( disp.x * 0.6, 1.0, disp.y * 0.6 ) );
`;

const GRASS_SURFACE = /* wgsl */`
	let camDist = distance( in.P, frame.cameraPos );
	if ( camDist < 1.35 ) {
		let camFade = smoothstep( 0.25, 1.35, camDist );
		if ( camFade <= 0.01 || floraBayer4( in.pixel ) >= camFade ) { discard; }
	}
	let t = in.vs.vT;
	let alb = mix( in.vs.vBase, in.vs.vTip, t * ( 0.35 + 0.65 * t ) );
	s.albedo = alb;
	s.normal = normalize( in.vs.vGN );
	s.roughness = 0.8;
	s.specularIntensity = 0.5;
	s.translucency = alb * vec3f( 0.9, 1.0, 0.5 ) * 0.22 * t;
	s.ao = mix( 0.5, 1.0, t );
`;

export function createGrassMaterial( module, terrainGPU ) {

	const modules = [ terrainGPU.module, module ];
	if ( terrainGPU.sunModulationModule ) modules.push( terrainGPU.sunModulationModule );
	const mat = new Material( {
		name: 'FloraGrass',
		side: 'double',
		roughness: 0.8,
		modules,
		attributes: { aOffset: 'vec4f' },
		varyings: { vBase: 'vec3f', vTip: 'vec3f', vT: 'f32', vGN: 'vec3f' },
		vertex: GRASS_VERTEX,
		surface: GRASS_SURFACE,
	} );
	if ( terrainGPU.sunModulationModule ) mat.defines.MATERIAL_SUN_MODULATION = 1;
	return mat;

}
