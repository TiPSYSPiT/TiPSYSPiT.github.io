/*
 * Filmtweaks: the r_filmTweak* dvars and r_gamma, a live preview on five maps,
 * and the seta lines for config_mp.cfg.
 *
 * The preview uses the game's own color pass, step for step:
 *   R_SetFilmInfo        (gfx_d3d/r_scene.cpp) picks the film values: the
 *                        r_filmTweak* dvars with r_filmUseTweaks 1, the map's
 *                        vision file otherwise; then r_desaturation (cheat
 *                        protected, Promod sets it to 0) turns the
 *                        desaturation d into d * ((1 - d) * r_desaturation + d).
 *   R_UpdateColorManipulation  turns them into three shader constants.
 *   postfx_color         the pixel shader in code_post_gfx_mp.ff (ps_2_0):
 *                        lum = dot(rgb, 0.299 0.587 0.114)
 *                        out = (rgb * w + lum) * (delta * lum + base) + bias
 *                        and the 8 bit render target clamps it to 0..1.
 *   R_CalcGammaRamp      (r_init.cpp) r_gamma: the graphics card's gamma ramp,
 *                        out ^ (1 / r_gamma), fullscreen only.
 * Written out, that is: contrast * ((1 - d) * rgb + d * lum) *
 * (dark + (light - dark) * lum) + brightness + 0.5 - 0.5 * contrast.
 *
 * The pictures are renders of the maps before any film pass (the CoD4 demo
 * viewer's 3D maps), so the preview grades them once, as the game does. Each
 * map has five spots (both spawns, A, B, mid): a 360 degree view of each
 * (assets/cod4/filmtweaks/360/<map>_<spot>.js, window.FILMTWEAK_CUBES, drawn
 * by filmtweaks-360.js) and its start view as a flat image
 * (assets/cod4/filmtweaks/<map>_<spot>.js, window.FILMTWEAK_IMAGES) for the
 * thumbnails, the grid, the numbers and browsers without WebGL. They are
 * plain scripts holding data URLs, so the preview works from disk too and
 * the pixels can be read back.
 */
(function ()
{
	"use strict";

	var el = window.UI.el;
	var copyText = window.UI.copyText;
	var setHint = function () {};

	var IMAGE_DIR = "assets/cod4/filmtweaks/";
	var CUBE_DIR = IMAGE_DIR + "360/";
	var IMAGE_W = 1280;
	var IMAGE_H = 688;
	var TAB_LINK = "#cod4/filmtweaks";

	// def c0 of postfx_color (float32 values of 0.299, 0.587, 0.114)
	var LUM = [0.298999995, 0.587000012, 0.114];

	// The film of each map's vision file (raw/vision/<map>.vision in
	// common_mp.ff): what a player sees with r_filmUseTweaks 0.
	var MAPS = [
		{ id: "mp_backlot", name: "Backlot", vision: { enable: 1, contrast: 1.471, brightness: 0.198, desat: 0.26,
			invert: 0, light: [1.051, 0.966, 0.821], dark: [0.71, 0.63, 0.56] } },
		{ id: "mp_citystreets", name: "Citystreets", vision: { enable: 1, contrast: 1.205, brightness: 0.123, desat: 0.33,
			invert: 0, light: [1.25, 1.08, 0.71], dark: [0.49, 0.47, 0.465] } },
		{ id: "mp_crash", name: "Crash", vision: { enable: 1, contrast: 1.4, brightness: 0.134, desat: 0.265,
			invert: 0, light: [1.179, 1.086, 1.024], dark: [0.7, 1.0215, 1.265] } },
		{ id: "mp_crossfire", name: "Crossfire", vision: { enable: 1, contrast: 1.55798, brightness: 0.265218,
			desat: 0.45, invert: 0, light: [1.0209, 1.05, 1.11], dark: [1.08003, 1.08, 1.13691] } },
		{ id: "mp_strike", name: "Strike", vision: { enable: 1, contrast: 1.6, brightness: 0.187093, desat: 0.368,
			invert: 0, light: [1.2, 0.942, 0.903], dark: [1.08003, 1.08, 1.13691] } }
	];
	var DEFAULT_MAP = "mp_crash";

	// Sunlight (r_lightTweakSunLight): each map's own value, which the game
	// sets at every map load from the map's worldspawn ("sunlight") and Promod
	// calls Stock (level.sunlight, maps/mp/<map>.gsc line 23, the same in
	// promod_x and cod4-promod), with the map's ambient and diffuse fraction:
	// below (stock - ambient) x diffuseFraction + ambient there is no direct
	// sun at all (R_CopyParseParamsFromDvars, gfx_d3d/r_bsp.cpp).
	var SUN = {
		mp_backlot: { stock: 1.3, ambient: 0.15, diffuseFraction: 0.5 },
		mp_citystreets: { stock: 0.78, ambient: 0.2, diffuseFraction: 0.5 },
		mp_crash: { stock: 1.3, ambient: 0.02, diffuseFraction: 0.5 },
		mp_crossfire: { stock: 1, ambient: 0.1, diffuseFraction: 0.5 },
		mp_strike: { stock: 1, ambient: 0.02, diffuseFraction: 0.5 }
	};

	// What Promod offers (promod/client.gsc setsunlight): 1.2 (a new player's
	// setting), Stock (the map's own) and Off (0: no direct sun).
	var SUN_CHOICES = [
		{ id: "1.2", label: "1.2" },
		{ id: "stock", label: "Stock" },
		{ id: "off", label: "Off" }
	];
	var SUN_MENU = "openscriptmenu quickpromodgfx 1";

	// The places on each map: where the 360 degree views were taken. Spawns:
	// the S&D spawn point nearest the spawns' middle; A, B and mid: where the
	// players of a recorded match stood most often near the bomb site or the
	// middle of the map. Eye height 60 units, as standing in the game.
	var SPOTS = [
		{ id: "att", name: "Attacker spawn", where: "attacker spawn" },
		{ id: "a", name: "A", where: "bomb site A" },
		{ id: "b", name: "B", where: "bomb site B" },
		{ id: "mid", name: "Mid", where: "mid" },
		{ id: "def", name: "Defender spawn", where: "defender spawn" }
	];
	var DEFAULT_SPOT = "att";

	// The start view of each spot, [yaw, pitch] in degrees (the game's: yaw
	// 0 looks along +x, 90 along +y): the most open direction from there,
	// leaning towards the spot's target. The flat images show exactly this.
	var START_VIEWS = {
		mp_backlot: { att: [0, -2], a: [65, -2], b: [175, -2], mid: [260, -2], def: [255, -2] },
		mp_citystreets: { att: [85, -2], a: [5, -2], b: [255, -2], mid: [250, -2], def: [265, -2] },
		mp_crash: { att: [260, -2], a: [325, -2], b: [170, -2], mid: [135, -2], def: [45, -2] },
		mp_crossfire: { att: [310, -2], a: [265, -2], b: [235, -2], mid: [155, -2], def: [160, -2] },
		mp_strike: { att: [25, -2], a: [165, -2], b: [265, -2], mid: [230, -2], def: [260, -2] }
	};
	var FOV = 80;               // degrees across, as cg_fov 80
	var TOUCH = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
	var FOV_MIN = 30;
	var FOV_MAX = 100;
	var KEEP_CUBES = 2;         // 360 degree views kept on the graphics card (one on a phone): ~130 MB each

	// Defaults and limits are the ones iw3mp.exe registers (R_RegisterDvars);
	// init() checks them against the dvars tab's data (js/cod4/dvars-subset.js),
	// which also says which are cheat protected.
	var CHEAT_TIP = "Cheat protected (registered with the cheat flag in stock 1.7): a seta line in your " +
		"config does nothing on a normal server. Promod's server can still set it, see the tag next to it.";
	var PROMOD_USE_TIP = "Promod sets this itself: the server's PROMOD_FILMTWEAK decides the start value, " +
		"and you switch it in the Promod quick menu (2. Film Tweaks: On/Off). Servers may set it through the " +
		"cheat flag; your config may not.";
	var PROMOD_INVERT_TIP = "Promod sets this to 0 and blocks the screen with \"SET R_FILMTWEAKINVERT TO 0\" " +
		"while it is anything else.";
	var GAMMA_TIP = "r_gamma is the graphics card's gamma ramp, not part of the picture: it only works in " +
		"fullscreen, and screenshots and recordings do not show it.";
	var SUN_PROMOD_TIP = "Promod sets this itself at every spawn, from your Promod setting: 1.2 (where new " +
		"players start), Stock (the map's own) or Off, kept in your Promod stats. Change it in the Promod menu, " +
		"Graphics, 1. Lighting, or with a key bound to " + SUN_MENU + " (Promod's Toggle Lighting); each press " +
		"goes 1.2, Stock, Off. A config line changes nothing: the dvar is cheat protected and the game sets it to " +
		"the map's own value at every map load.";
	var SUN_SPEC = { key: "sun", dvar: "r_lightTweakSunLight", label: "Sunlight", cheat: true,
		promod: "Promod controlled", promodTip: SUN_PROMOD_TIP,
		desc: "The direct sun's strength. Stock is the map's own (Backlot 1.3, Citystreets 0.78, Crash 1.3, " +
			"Crossfire 1, Strike 1), as without Promod; Off leaves no direct sun. Only the sunlit parts change. " +
			"The preview scales the sun's share of the light the way the game does, from the map's 3D render." };
	var TINT_TIP = "The swatch is the tint's color; the numbers set its strength, up to 2 per channel. " +
		"Picking a color keeps the strength of the strongest channel.";

	var BOOLS = {
		useTweaks: { key: "useTweaks", dvar: "r_filmUseTweaks", def: 0, label: "Use tweaks",
			promod: "Promod controlled", promodTip: PROMOD_USE_TIP,
			desc: "1 uses the values below instead of the map's own film colors. 0 shows every map the way " +
				"it ships, whatever the values below say." },
		enable: { key: "enable", dvar: "r_filmTweakEnable", def: 0, label: "Film on", film: true,
			desc: "The film color pass itself. With tweaks in use and this at 0 the picture gets no color " +
				"grading at all, not even the map's own." },
		invert: { key: "invert", dvar: "r_filmTweakInvert", def: 0, label: "Invert", film: true,
			promod: "Promod enforced", promodTip: PROMOD_INVERT_TIP,
			desc: "Turns the picture into its negative." }
	};

	var SCALARS = {
		brightness: { key: "brightness", dvar: "r_filmTweakBrightness", def: 0, min: -1, max: 1, step: 0.01,
			label: "Brightness", film: true,
			desc: "Added to every pixel after the contrast: 0.1 lifts the whole picture by a tenth of white." },
		contrast: { key: "contrast", dvar: "r_filmTweakContrast", def: 1.4, min: 0, max: 4, step: 0.01,
			label: "Contrast", film: true,
			desc: "Stretches every color away from middle gray: 1 leaves it, 2 doubles the distance. The " +
				"game subtracts (contrast - 1) / 2, so raise Brightness with it to keep the picture as bright." },
		desat: { key: "desat", dvar: "r_filmTweakDesaturation", def: 0.2, min: 0, max: 1, step: 0.01,
			label: "Desaturation", film: true,
			desc: "Mixes each color towards its gray: 0 keeps the colors, 1 is black and white." },
		gamma: { key: "gamma", dvar: "r_gamma", def: 0.8, min: 0.5, max: 3, step: 0.01, label: "Gamma",
			tip: GAMMA_TIP,
			desc: "The Brightness slider of the game's graphics options. Above 1 it brightens the dark and " +
				"middle tones, below 1 it darkens them; 1 leaves the picture as it is." }
	};

	var TINTS = {
		light: { key: "light", dvar: "r_filmTweakLightTint", def: [1.1, 1.05, 0.85], min: 0, max: 2, step: 0.01,
			label: "Light tint", film: true, tip: TINT_TIP,
			desc: "Color multiplier for the bright parts of the picture: 1 1 1 leaves them, above 1 " +
				"strengthens that channel." },
		dark: { key: "dark", dvar: "r_filmTweakDarkTint", def: [0.7, 0.85, 1], min: 0, max: 2, step: 0.01,
			label: "Dark tint", film: true, tip: TINT_TIP,
			desc: "Color multiplier for the dark parts. In between, the game blends the two tints by each " +
				"pixel's brightness." }
	};

	// The rows, top to bottom.
	var ROWS = [BOOLS.useTweaks, BOOLS.enable, SCALARS.brightness, SCALARS.contrast, SCALARS.desat,
		TINTS.light, TINTS.dark, BOOLS.invert, SCALARS.gamma];

	// The values one map keeps of its own in the per-map setup: exactly what
	// its bind line writes. The three switches (r_filmUseTweaks,
	// r_filmTweakEnable, r_filmTweakInvert) are the same for every map.
	var PER_MAP_KEYS = ["brightness", "contrast", "dark", "desat", "light", "gamma"];

	var CHANNELS = ["red", "green", "blue"];

	// Presets, in the order of the list: six suggestions that set the film
	// values and leave r_gamma alone, then four made for seeing enemies (lifted
	// shadows, full colors, highlights pressed together rather than cut; each
	// curve rises all the way, so nothing turns over), TiPSY's and four
	// examples - these nine set every dvar, r_gamma too. A preset goes to
	// every map.
	var PRESETS = [
		{ name: "Stock", desc: "Tweaks off: every map with its own film colors.",
			v: { useTweaks: 0, enable: 0, brightness: 0, contrast: 1.4, desat: 0.2, invert: 0,
				light: [1.1, 1.05, 0.85], dark: [0.7, 0.85, 1] } },
		{ name: "Tweak defaults", desc: "Tweaks on with the game's default values: what Promod's Film " +
			"Tweaks: On shows on a config without values of its own.",
			v: { useTweaks: 1, enable: 1, brightness: 0, contrast: 1.4, desat: 0.2, invert: 0,
				light: [1.1, 1.05, 0.85], dark: [0.7, 0.85, 1] } },
		{ name: "Bright & clear", desc: "Brighter, full colors, neutral tints.",
			v: { useTweaks: 1, enable: 1, brightness: 0.17, contrast: 1.25, desat: 0, invert: 0,
				light: [1.05, 1.05, 1.05], dark: [1, 1, 1] } },
		{ name: "High contrast", desc: "Deep shadows and strong highlights, neutral tints.",
			v: { useTweaks: 1, enable: 1, brightness: 0.3, contrast: 1.7, desat: 0, invert: 0,
				light: [1, 1, 1], dark: [1, 1, 1] } },
		{ name: "Cold", desc: "Blue shadows, slightly cool highlights.",
			v: { useTweaks: 1, enable: 1, brightness: 0.2, contrast: 1.45, desat: 0, invert: 0,
				light: [0.95, 1, 1.1], dark: [0.95, 1.08, 1.35] } },
		{ name: "Warm", desc: "Golden light, a little less saturated.",
			v: { useTweaks: 1, enable: 1, brightness: 0.16, contrast: 1.4, desat: 0.1, invert: 0,
				light: [1.15, 1.05, 0.9], dark: [1.2, 1.05, 0.85] } },
		{ name: "Clear", desc: "Brighter shadows on every map, natural colors, no tint.",
			v: { useTweaks: 1, enable: 1, brightness: 0.26, contrast: 1.6, desat: 0, invert: 0,
				light: [0.75, 0.75, 0.75], dark: [1.13, 1.13, 1.13], gamma: 1.1 } },
		{ name: "Shadow Lift", desc: "The brightest shadows, for dark corners; paler in full sun.",
			v: { useTweaks: 1, enable: 1, brightness: 0.24, contrast: 1.6, desat: 0, invert: 0,
				light: [0.75, 0.75, 0.75], dark: [1.22, 1.22, 1.22], gamma: 1.2 } },
		{ name: "Cool Shadows", desc: "Clear with blue shadows, so warm tones stand out.",
			v: { useTweaks: 1, enable: 1, brightness: 0.26, contrast: 1.6, desat: 0, invert: 0,
				light: [0.76, 0.75, 0.71], dark: [1.04, 1.13, 1.31], gamma: 1.1 } },
		{ name: "Warm Punch", desc: "Warm and sunlit, the most contrast of the four.",
			v: { useTweaks: 1, enable: 1, brightness: 0.29, contrast: 1.7, desat: 0, invert: 0,
				light: [0.82, 0.78, 0.69], dark: [0.98, 0.93, 0.85], gamma: 1.2 } },
		{ name: "TiPSY's", desc: "Cool highlights, strong contrast, a little brighter.",
			v: { useTweaks: 1, enable: 1, brightness: 0.18, contrast: 1.8, desat: 0, invert: 0,
				light: [0.55, 0.7, 0.8], dark: [1.55, 1.55, 2], gamma: 1.2 } },
		{ name: "Example 1", desc: "Green highlights, the strongest contrast.",
			v: { useTweaks: 1, enable: 1, brightness: 0.18, contrast: 1.9, desat: 0, invert: 0,
				light: [0.5, 0.7, 0.5], dark: [1.65, 1.65, 2], gamma: 1.1 } },
		{ name: "Example 2", desc: "Bright and blue, with a low r_gamma.",
			v: { useTweaks: 1, enable: 1, brightness: 0.3, contrast: 1.5, desat: 0, invert: 0,
				light: [0.45, 0.55, 0.7], dark: [1.6, 1.66, 1.9], gamma: 0.7 } },
		{ name: "Example 3", desc: "Soft contrast, light blue shadows and highlights, a high r_gamma.",
			v: { useTweaks: 1, enable: 1, brightness: 0, contrast: 1.2, desat: 0, invert: 0,
				light: [0.8, 0.8, 1.2], dark: [1.8, 1.8, 2], gamma: 1.5 } },
		{ name: "Example 4", desc: "Yellowish highlights, blue shadows, r_gamma 1.",
			v: { useTweaks: 1, enable: 1, brightness: 0.255, contrast: 1.6, desat: 0, invert: 0,
				light: [0.7, 0.7, 0.55], dark: [1.25, 1.35, 1.81], gamma: 1 } }
	];

	// The bind key of each map in the per-map setup, in map order.
	// F1 and F2 go to the Promod toggles below, the filmtweak binds start at F3.
	var DEFAULT_KEYS = ["F3", "F4", "F5", "F6", "F7"];

	// Promod's own graphics toggles (maps/mp/gametypes/_quickmessages.gsc
	// quickpromodgfx, the same in promod_x and cod4-promod; Promod's Controls
	// menu calls them Toggle Lighting and Toggle Film Tweaks): a menu response
	// the server answers, so they do nothing without Promod.
	var TOGGLES = [
		{ response: 1, name: "TOGGLE_LIGHTING", title: "Toggle Lighting", key: "F1", on: true,
			desc: "Each press steps the sunlight: 1.2, Stock (the map's own), Off; Promod keeps the choice. " +
				"The Sunlight row above shows each." },
		{ response: 2, name: "TOGGLE_FILMTWEAKS", title: "Toggle Film Tweaks", key: "F2", on: true,
			desc: "Switches r_filmUseTweaks on and off: your film values or the map's own film. Promod keeps the " +
				"choice." }
	];
	var TOGGLE_TIP = "Promod only: the key sends a menu response (openScriptMenu quickpromodgfx) that Promod's " +
		"server answers; without Promod it does nothing.";

	/* ---------- state ---------- */

	var values = {};
	var view = { map: DEFAULT_MAP, spot: DEFAULT_SPOT, cam: { yaw: 0, pitch: 0, fov: FOV }, mode: "single", promod: true,
		gamma: true, clip: false, split: 0.5 };
	var perMap = null;          // map id -> its own values (PER_MAP_KEYS); set up in init()
	// The per-map setup's "All maps" switch. Off: each map has its own values
	// and its own bind. On: one set of values and one bind for every map;
	// the per-map values stay as they are until it is off again.
	var allMaps = false;        // switched on in init(): All maps is on when the tab opens
	var allKey = "F3";          // bind key of the one all-maps bind
	var allName = "";           // console name of the all-maps bind ("" = the default, ALL_MAPS)
	var keys = {};              // map id -> bind key of the per-map setup
	// Promod's sunlight setting: "1.2", "stock" or "off" (one for every map).
	// The tab starts where a new Promod player does: 1.2 (PROMOD_SUNLIGHT 0).
	var DEFAULT_SUN = "1.2";
	var sunChoice = DEFAULT_SUN;
	var composites = [];        // renderer keys of start views drawn with another sunlight
	var names = {};             // map id -> console name of its bind ("" = the default, e.g. BACKLOT)
	// Whether a map was given values of its own (with All maps off). Until
	// then, switching All maps off starts every map from the shared values.
	var perMapOwn = false;

	var fields = {};            // key -> input or [r, g, b] inputs
	var swatches = {};          // tint key -> color input
	var switches = {};          // bool key -> switch button
	var offHints = {};          // switch key -> its hint after an import that turned it off
	var dom = {};

	var renderer = null;
	var images = {};            // image id (<map>_<spot>) -> decoded Image of the start view
	var loading = {};           // image id -> true while its script loads
	var imageRound = 0;         // counts releaseImages(): a start view asked for before one is not wanted
	var samples = {};           // image id -> Float32Array of a small copy, for the numbers
	var measured = {};          // "id|pass" -> the numbers of measure(), until a sample changes
	var measuredCount = 0;
	var pano = null;            // the 360 degree views (filmtweaks-360.js), null without WebGL
	var cubeLoading = {};       // image id -> true while its 360 degree view loads
	var cubeFailed = {};        // image id -> true when it could not be shown
	var cubeOrder = [];         // the 360 degree views on the graphics card, oldest first
	var cubeRound = 0;          // counts releaseCubes(): a view asked for before one is not wanted
	var frame = 0;
	var started = false;

	/* ---------- numbers ---------- */

	// "0.18" rather than "0.180000", always with a point (String() never
	// uses the system's decimal comma).
	function fmt(value)
	{
		var v = Math.round(value * 10000) / 10000;
		return String(v === 0 ? 0 : v);
	}

	function clamp(spec, value)
	{
		return Math.min(spec.max, Math.max(spec.min, value));
	}

	function round2(value)
	{
		return Math.round(value * 100) / 100;
	}

	function rangeText(spec)
	{
		return fmt(spec.min) + " – " + fmt(spec.max);
	}

	function defaults()
	{
		var v = {};
		ROWS.forEach(function (spec)
		{
			v[spec.key] = Array.isArray(spec.def) ? spec.def.slice() : spec.def;
		});
		return v;
	}

	// The tab starts (and resets) with filmtweaks on: the game's defaults
	// (both switches 0 there), with r_filmUseTweaks 1 and r_filmTweakEnable 1,
	// so the preview and the lines show the values at once. A preset or an
	// import that leaves either switch out turns it on as well.
	var SWITCHES_ON = { useTweaks: 1, enable: 1 };

	function startValues()
	{
		return switchesOn(defaults(), {});
	}

	// next with each switch that `given` does not set turned on.
	function switchesOn(next, given)
	{
		Object.keys(SWITCHES_ON).forEach(function (key)
		{
			if (!given.hasOwnProperty(key))
			{
				next[key] = SWITCHES_ON[key];
			}
		});
		return next;
	}

	// The given keys of a settings object, arrays copied.
	function copyKeys(source, keyList)
	{
		var out = {};
		keyList.forEach(function (key)
		{
			if (source.hasOwnProperty(key))
			{
				out[key] = Array.isArray(source[key]) ? source[key].slice() : source[key];
			}
		});
		return out;
	}

	function allKeys()
	{
		return ROWS.map(function (spec) { return spec.key; });
	}

	function mapById(id)
	{
		for (var i = 0; i < MAPS.length; i++)
		{
			if (MAPS[i].id === id)
			{
				return MAPS[i];
			}
		}
		return null;
	}

	function spotById(id)
	{
		for (var i = 0; i < SPOTS.length; i++)
		{
			if (SPOTS[i].id === id)
			{
				return SPOTS[i];
			}
		}
		return null;
	}

	// The picture of a spot: its start view, and its 360 degree view.
	function imageId(mapId, spot)
	{
		return mapId + "_" + spot;
	}

	function shownId()
	{
		return imageId(view.map, view.spot);
	}

	// The sunlight a map is shown with: Promod's setting; without Promod the
	// map's own (the dvar is cheat protected).
	function sunValue(mapId)
	{
		var choice = view.promod ? sunChoice : "stock";
		return choice === "1.2" ? 1.2 : choice === "off" ? 0 : SUN[mapId].stock;
	}

	// The direct sun's color is sunColor x (sunlight - min) (gfx_d3d/r_bsp.cpp,
	// r_bsp_load_obj.cpp): its share of the light, against the map's own.
	function sunFactor(mapId)
	{
		var m = SUN[mapId];
		var min = (m.stock - m.ambient) * m.diffuseFraction + m.ambient;
		var f = Math.max(0, sunValue(mapId) - min) / (m.stock - min);
		return Math.abs(f - 1) < 1e-9 ? 1 : f;
	}

	// The same view without direct sun.
	function offId(id)
	{
		return id + "_sunoff";
	}

	// The start view of a spot as drawn now: the stored picture with the map's
	// own sun, or - with another sunlight - the view without sun plus f times
	// the sun's share, per pixel, into an 8 bit picture as the game's frame.
	// -> { key, sunPending } (the key null while the picture itself loads).
	function flatOf(mapId, spot)
	{
		var id = imageId(mapId, spot);
		var f = sunFactor(mapId);
		if (renderer === null || !renderer.has(id))
		{
			return { key: null, sunPending: false };
		}
		if (f === 1)
		{
			return { key: id, sunPending: false };
		}
		var off = offId(id);
		if (!images[off])
		{
			loadImage(off);
			return { key: id, sunPending: true };
		}
		var key = id + "@" + f.toFixed(5);
		if (!renderer.has(key))
		{
			var mixed = mixSun(images[id], images[off], f, IMAGE_W, IMAGE_H);
			renderer.upload(key, mixed);
			takeSample(key, mixed);
			composites.push(key);
		}
		return { key: key, sunPending: false };
	}

	// A view with another sunlight: the picture without sun plus f times the
	// sun's share, per pixel, into an 8 bit picture as the game's frame.
	function mixSun(litImage, offImage, f, w, h)
	{
		var read = function (img)
		{
			var c = document.createElement("canvas");
			c.width = w;
			c.height = h;
			var g = c.getContext("2d", { willReadFrequently: true });
			g.drawImage(img, 0, 0, w, h);
			return { canvas: c, ctx: g, data: g.getImageData(0, 0, w, h) };
		};
		var lit = read(litImage);
		var dark = read(offImage).data.data;
		var px = lit.data.data;
		for (var i = 0; i < px.length; i += 4)
		{
			for (var c = 0; c < 3; c++)
			{
				px[i + c] = Math.round(dark[i + c] + f * (px[i + c] - dark[i + c]));
			}
		}
		lit.ctx.putImageData(lit.data, 0, 0);
		return lit.canvas;
	}

	/* ---------- the spots' small pictures ---------- */

	// The spot buttons show each spot with your settings. A start view is
	// about 1 MB (lossless), so the four spots not shown are drawn from small
	// copies instead: assets/cod4/filmtweaks/<map>_spots.js, one script per map
	// with every spot's view with and without sun, 192 x 104. A spot that was
	// shown is drawn from its start view, which is loaded then.
	var SPOT_SRC_W = 192;
	var SPOT_SRC_H = 104;
	var spotImages = {};        // map id -> { spot id: [Image with sun, Image without] }
	var spotLoading = {};       // map id -> true while its script loads
	var spotFailed = {};        // map id -> true: no small copies, the start views are loaded instead
	var spotKeys = [];          // renderer keys of small copies

	function loadSpotThumbs(mapId)
	{
		if (spotImages[mapId] || spotLoading[mapId] || spotFailed[mapId])
		{
			return;
		}
		spotLoading[mapId] = true;
		var round = imageRound;
		var failed = function ()
		{
			if (round !== imageRound)
			{
				return;
			}
			spotLoading[mapId] = false;
			spotFailed[mapId] = true;
			loadImages();               // (the start views of the other spots, as without small copies)
		};
		var script = document.createElement("script");
		script.src = IMAGE_DIR + mapId + "_spots.js";
		script.onload = function ()
		{
			var set = window.FILMTWEAK_SPOTS && window.FILMTWEAK_SPOTS[mapId];
			script.parentNode.removeChild(script);
			if (window.FILMTWEAK_SPOTS)
			{
				delete window.FILMTWEAK_SPOTS[mapId];
			}
			if (round !== imageRound)
			{
				return;
			}
			var complete = set && SPOTS.every(function (spot)
			{
				return Array.isArray(set[spot.id]) && set[spot.id].length === 2;
			});
			if (!complete)
			{
				failed();
				return;
			}
			var loaded = {};
			var left = SPOTS.length * 2;
			var bad = false;
			SPOTS.forEach(function (spot)
			{
				loaded[spot.id] = set[spot.id].map(function (url)
				{
					var img = new Image();
					img.onload = img.onerror = function (event)
					{
						bad = bad || event.type === "error";
						if (--left > 0 || round !== imageRound)
						{
							return;
						}
						if (bad)
						{
							failed();
							return;
						}
						spotLoading[mapId] = false;
						spotImages[mapId] = loaded;
						spotKey = "";
						schedule();
					};
					img.src = url;
					return img;
				});
			});
		};
		script.onerror = function ()
		{
			script.parentNode.removeChild(script);
			failed();
		};
		document.head.appendChild(script);
	}

	// The renderer key a spot's button is drawn from (null while it loads):
	// the shown spot's start view, a visited spot's start view when it is
	// there with the chosen sunlight, else the small copy.
	function spotThumbOf(mapId, spot)
	{
		if (renderer === null)
		{
			return null;
		}
		var id = imageId(mapId, spot);
		if ((mapId === view.map && spot === view.spot) || spotFailed[mapId])
		{
			return flatOf(mapId, spot).key;
		}
		var f = sunFactor(mapId);
		var at = f === 1 ? "" : "@" + f.toFixed(5);
		if (renderer.has(id) && (f === 1 || renderer.has(id + at) || images[offId(id)]))
		{
			return flatOf(mapId, spot).key;
		}
		var pair = spotImages[mapId] && spotImages[mapId][spot];
		if (!pair)
		{
			return null;
		}
		var key = "s:" + id + at;
		if (!renderer.has(key))
		{
			if (f === 1)
			{
				renderer.upload(key, pair[0], SPOT_SRC_W, SPOT_SRC_H);
				spotKeys.push(key);
			}
			else
			{
				renderer.upload(key, mixSun(pair[0], pair[1], f, SPOT_SRC_W, SPOT_SRC_H), SPOT_SRC_W, SPOT_SRC_H);
				composites.push(key);
			}
		}
		return key;
	}

	// Another sunlight: the pictures drawn for the last one go.
	function dropComposites()
	{
		composites.forEach(function (key)
		{
			if (renderer !== null)
			{
				renderer.drop(key);
			}
			delete samples[key];
		});
		composites = [];
		forgetMeasures();
	}

	function startView(mapId, spot)
	{
		var v = START_VIEWS[mapId] && START_VIEWS[mapId][spot];
		return v ? v : [0, 0];
	}

	/* ---------- the color pass ---------- */

	// The settings a map is shown with: in the per-map setup the map's own
	// values and the shared switches, otherwise the one set of values.
	function settingsFor(mapId)
	{
		if (allMaps || perMap === null || !perMap[mapId])
		{
			return values;
		}
		var s = copyKeys(values, allKeys());
		PER_MAP_KEYS.forEach(function (key)
		{
			s[key] = Array.isArray(perMap[mapId][key]) ? perMap[mapId][key].slice() : perMap[mapId][key];
		});
		return s;
	}

	// R_SetFilmInfo: which film the game uses. Promod's server sets
	// r_filmTweakInvert 0 and r_desaturation 0.
	function engineFilm(settings, map, useTweaks)
	{
		var f = useTweaks ? settings : map.vision;
		var invert = f.invert ? 1 : 0;
		if (view.promod && useTweaks)
		{
			invert = 0;
		}
		var rDesat = view.promod ? 0 : 1;
		return {
			enable: f.enable ? 1 : 0,
			contrast: f.contrast,
			brightness: f.brightness,
			desat: f.desat * ((1 - f.desat) * rDesat + f.desat),
			invert: invert,
			light: f.light,
			dark: f.dark
		};
	}

	// R_UpdateColorManipulation: the shader constants. With the film off the
	// shader still runs, with constants that leave the picture as it is.
	function constants(f)
	{
		if (!f.enable)
		{
			return { bias: 0, w: 4095, base: [1 / 4096, 1 / 4096, 1 / 4096], delta: [0, 0, 0] };
		}
		var d = Math.max(f.desat, 1 / 4096);
		var ts = f.contrast * d;
		var tb = f.brightness + 0.5 - f.contrast * 0.5;
		if (f.invert)
		{
			ts = -ts;
			tb += 1;
		}
		return {
			bias: tb,
			w: 1 / d - 1,
			base: [f.dark[0] * ts, f.dark[1] * ts, f.dark[2] * ts],
			delta: [(f.light[0] - f.dark[0]) * ts, (f.light[1] - f.dark[1]) * ts, (f.light[2] - f.dark[2]) * ts]
		};
	}

	// What a map looks like: "after" with the settings, "before" with
	// r_filmUseTweaks 0 (the map's own film).
	function passFor(mapId, before)
	{
		var settings = settingsFor(mapId);
		return passWith(settings, mapById(mapId), before ? false : settings.useTweaks === 1);
	}

	function passWith(settings, map, useTweaks)
	{
		return {
			k: constants(engineFilm(settings, map, useTweaks)),
			gammaExp: view.gamma ? 1 / settings.gamma : 1
		};
	}

	/* ---------- renderers ---------- */

	var VERTEX_SHADER =
		"attribute vec2 a_pos;\n" +
		"varying vec2 v_uv;\n" +
		"void main()\n" +
		"{\n" +
		"\tv_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);\n" +
		"\tgl_Position = vec4(a_pos, 0.0, 1.0);\n" +
		"}\n";

	// postfx_color, then the render target (clamp, 8 bit), then the gamma
	// ramp, then the optional marks for lost detail.
	var FRAGMENT_SHADER =
		"uniform sampler2D u_image;\n" +
		"uniform vec4 u_bias;\n" +
		"uniform vec3 u_base;\n" +
		"uniform vec3 u_delta;\n" +
		"uniform float u_gamma;\n" +
		"uniform float u_clip;\n" +
		"varying vec2 v_uv;\n" +
		"void main()\n" +
		"{\n" +
		"\tvec3 c = texture2D(u_image, v_uv).rgb;\n" +
		"\tfloat lum = dot(c, vec3(0.298999995, 0.587000012, 0.114));\n" +
		"\tvec3 o = (c * u_bias.w + lum) * (u_delta * lum + u_base) + u_bias.xyz;\n" +
		"\tvec3 s = floor(clamp(o, 0.0, 1.0) * 255.0 + 0.5) / 255.0;\n" +
		"\tif (u_gamma != 1.0)\n" +
		"\t{\n" +
		"\t\ts = pow(s, vec3(u_gamma));\n" +
		"\t}\n" +
		"\tif (u_clip > 0.5)\n" +
		"\t{\n" +
		"\t\tfloat hi = max(max(o.r, o.g), o.b);\n" +
		"\t\tif (hi > 1.002)\n" +
		"\t\t{\n" +
		"\t\t\ts = mix(s, vec3(1.0, 0.1, 0.4), 0.72);\n" +
		"\t\t}\n" +
		"\t\telse if (hi < 0.02)\n" +
		"\t\t{\n" +
		"\t\t\ts = mix(s, vec3(0.1, 0.6, 1.0), 0.72);\n" +
		"\t\t}\n" +
		"\t}\n" +
		"\tgl_FragColor = vec4(s, 1.0);\n" +
		"}\n";

	function makeGlRenderer()
	{
		var canvas = document.createElement("canvas");
		var opts = { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false,
			preserveDrawingBuffer: true };
		var gl = null;
		try
		{
			gl = canvas.getContext("webgl", opts) || canvas.getContext("experimental-webgl", opts);
		}
		catch (err)
		{
			gl = null;
		}
		if (!gl)
		{
			return null;
		}

		var high = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
		var precision = high && high.precision > 0 ? "highp" : "mediump";

		function compile(type, source)
		{
			var shader = gl.createShader(type);
			gl.shaderSource(shader, source);
			gl.compileShader(shader);
			return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
		}

		var vs = compile(gl.VERTEX_SHADER, VERTEX_SHADER);
		var fs = compile(gl.FRAGMENT_SHADER, "precision " + precision + " float;\n" + FRAGMENT_SHADER);
		if (vs === null || fs === null)
		{
			return null;
		}
		var program = gl.createProgram();
		gl.attachShader(program, vs);
		gl.attachShader(program, fs);
		gl.linkProgram(program);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS))
		{
			return null;
		}
		gl.useProgram(program);

		var buffer = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
		var pos = gl.getAttribLocation(program, "a_pos");
		gl.enableVertexAttribArray(pos);
		gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);

		var u = {};
		["u_image", "u_bias", "u_base", "u_delta", "u_gamma", "u_clip"].forEach(function (name)
		{
			u[name] = gl.getUniformLocation(program, name);
		});
		gl.uniform1i(u.u_image, 0);

		var textures = {};
		canvas.width = IMAGE_W;
		canvas.height = IMAGE_H;

		return {
			canvas: canvas,
			has: function (id) { return textures.hasOwnProperty(id); },
			drop: function (id)
			{
				if (textures[id])
				{
					gl.deleteTexture(textures[id].tex);
					delete textures[id];
				}
			},
			// From the pixels a 2D canvas decodes, not from the image itself:
			// the GPU's own decode of a webp can be a level off here and there,
			// which a strong contrast multiplies.
			// (w x h: the picture's size; a start view's when left out)
			upload: function (id, img, w, h)
			{
				w = w || IMAGE_W;
				h = h || IMAGE_H;
				var tmp = document.createElement("canvas");
				tmp.width = w;
				tmp.height = h;
				var tctx = tmp.getContext("2d");
				tctx.drawImage(img, 0, 0, w, h);
				var pixels = tctx.getImageData(0, 0, w, h);
				var tex = gl.createTexture();
				gl.bindTexture(gl.TEXTURE_2D, tex);
				gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
				gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
				gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
				gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE,
					new Uint8Array(pixels.data.buffer));
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
				textures[id] = { tex: tex, w: w, h: h };
			},
			// The pass at w x h, never below the picture's own size (a smaller
			// copy is scaled down from that afterwards): on a large or dense
			// screen the pass then runs at the size shown, as the game's does.
			// -> where the result is on the canvas, for drawImage().
			draw: function (id, pass, clip, w, h)
			{
				var k = pass.k;
				var t = textures[id];
				w = Math.max(t.w, Math.round(w || t.w));
				h = Math.max(t.h, Math.round(h || t.h));
				// the canvas only grows: a change of size clears it and its buffer is made anew
				if (canvas.width < w || canvas.height < h)
				{
					canvas.width = Math.max(canvas.width, w);
					canvas.height = Math.max(canvas.height, h);
				}
				gl.viewport(0, 0, w, h);
				gl.bindTexture(gl.TEXTURE_2D, t.tex);
				gl.uniform4f(u.u_bias, k.bias, k.bias, k.bias, k.w);
				gl.uniform3f(u.u_base, k.base[0], k.base[1], k.base[2]);
				gl.uniform3f(u.u_delta, k.delta[0], k.delta[1], k.delta[2]);
				gl.uniform1f(u.u_gamma, pass.gammaExp);
				gl.uniform1f(u.u_clip, clip ? 1 : 0);
				gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
				// (WebGL's rows run upwards: the viewport is the canvas's bottom left)
				return { canvas: canvas, x: 0, y: canvas.height - h, w: w, h: h };
			}
		};
	}

	// Without WebGL the same pass runs per pixel, at the picture's own size.
	function makeCpuRenderer()
	{
		var sources = {};           // id -> { data, w, h }
		var buffers = {};           // "w x h" -> { canvas, ctx, out }: one per picture size

		function bufferFor(w, h)
		{
			var key = w + "x" + h;
			if (!buffers[key])
			{
				var canvas = document.createElement("canvas");
				canvas.width = w;
				canvas.height = h;
				var ctx = canvas.getContext("2d");
				buffers[key] = { canvas: canvas, ctx: ctx, out: ctx.createImageData(w, h) };
			}
			return buffers[key];
		}

		return {
			canvas: bufferFor(IMAGE_W, IMAGE_H).canvas,
			has: function (id) { return sources.hasOwnProperty(id); },
			drop: function (id) { delete sources[id]; },
			upload: function (id, img, w, h)
			{
				w = w || IMAGE_W;
				h = h || IMAGE_H;
				var tmp = document.createElement("canvas");
				tmp.width = w;
				tmp.height = h;
				var tctx = tmp.getContext("2d");
				tctx.drawImage(img, 0, 0, w, h);
				sources[id] = { data: tctx.getImageData(0, 0, w, h).data, w: w, h: h };
			},
			draw: function (id, pass, clip)
			{
				var source = sources[id];
				var buffer = bufferFor(source.w, source.h);
				var src = source.data;
				var dst = buffer.out.data;
				var k = pass.k;
				var ramp = new Uint8ClampedArray(256);
				for (var i = 0; i < 256; i++)
				{
					ramp[i] = Math.round(Math.pow(i / 255, pass.gammaExp) * 255);
				}
				var o = [0, 0, 0];
				for (var p = 0; p < src.length; p += 4)
				{
					var r = src[p] / 255;
					var g = src[p + 1] / 255;
					var b = src[p + 2] / 255;
					var lum = r * LUM[0] + g * LUM[1] + b * LUM[2];
					o[0] = (r * k.w + lum) * (k.delta[0] * lum + k.base[0]) + k.bias;
					o[1] = (g * k.w + lum) * (k.delta[1] * lum + k.base[1]) + k.bias;
					o[2] = (b * k.w + lum) * (k.delta[2] * lum + k.base[2]) + k.bias;
					for (var c = 0; c < 3; c++)
					{
						dst[p + c] = ramp[Math.round(Math.min(1, Math.max(0, o[c])) * 255)];
					}
					if (clip)
					{
						var hi = Math.max(o[0], o[1], o[2]);
						var mark = hi > 1.002 ? [255, 26, 102] : (hi < 0.02 ? [26, 153, 255] : null);
						if (mark !== null)
						{
							for (c = 0; c < 3; c++)
							{
								dst[p + c] = dst[p + c] * 0.28 + mark[c] * 0.72;
							}
						}
					}
					dst[p + 3] = 255;
				}
				buffer.ctx.putImageData(buffer.out, 0, 0);
				return { canvas: buffer.canvas, x: 0, y: 0, w: source.w, h: source.h };
			}
		};
	}

	// A start view with a pass, onto a 2D canvas at W x H.
	function paint(ctx, id, pass, clip, W, H)
	{
		var r = renderer.draw(id, pass, clip, W, H);
		ctx.drawImage(r.canvas, r.x, r.y, r.w, r.h, 0, 0, W, H);
	}

	/* ---------- the numbers under the preview ---------- */

	var SAMPLE_W = 160;
	var SAMPLE_H = 86;

	function takeSample(id, img)
	{
		var tmp = document.createElement("canvas");
		tmp.width = SAMPLE_W;
		tmp.height = SAMPLE_H;
		var ctx = tmp.getContext("2d");
		ctx.drawImage(img, 0, 0, SAMPLE_W, SAMPLE_H);
		var data = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;
		var rgb = new Float32Array(SAMPLE_W * SAMPLE_H * 3);
		for (var i = 0, j = 0; i < data.length; i += 4, j += 3)
		{
			rgb[j] = data[i] / 255;
			rgb[j + 1] = data[i + 1] / 255;
			rgb[j + 2] = data[i + 2] / 255;
		}
		samples[id] = rgb;
		forgetMeasures();
	}

	function forgetMeasures()
	{
		measured = {};
		measuredCount = 0;
	}

	// The sum of the q smallest values of a (whose order changes): a selection
	// around the q-th smallest instead of sorting all of them.
	function lowestSum(a, q)
	{
		var lo = 0;
		var hi = a.length - 1;
		var want = q - 1;
		while (lo < hi)
		{
			var pivot = a[(lo + hi) >> 1];
			var i = lo;
			var j = hi;
			while (i <= j)
			{
				while (a[i] < pivot)
				{
					i++;
				}
				while (a[j] > pivot)
				{
					j--;
				}
				if (i <= j)
				{
					var t = a[i];
					a[i] = a[j];
					a[j] = t;
					i++;
					j--;
				}
			}
			if (want <= j)
			{
				hi = j;
			}
			else if (want >= i)
			{
				lo = i;
			}
			else
			{
				break;
			}
		}
		var sum = 0;
		for (var k = 0; k < q; k++)
		{
			sum += a[k];
		}
		return sum;
	}

	// Share of pixels cut at white and near black, the average brightness
	// and the average of the darkest quarter (where enemies hide), as seen
	// after the gamma ramp.
	function measure(id, pass)
	{
		var k = pass.k;
		var key = [id, k.w, k.bias, k.base.join(","), k.delta.join(","), pass.gammaExp].join("|");
		if (measured[key])
		{
			return measured[key];
		}
		if (measuredCount > 400)
		{
			forgetMeasures();
		}
		var rgb = samples[id];
		var n = rgb.length / 3;
		var lums = new Float32Array(n);
		var cut = 0;
		var black = 0;
		var sum = 0;
		var o = [0, 0, 0];
		for (var i = 0, j = 0; i < n; i++, j += 3)
		{
			var lum = rgb[j] * LUM[0] + rgb[j + 1] * LUM[1] + rgb[j + 2] * LUM[2];
			var hi = -Infinity;
			for (var c = 0; c < 3; c++)
			{
				o[c] = (rgb[j + c] * k.w + lum) * (k.delta[c] * lum + k.base[c]) + k.bias;
				hi = Math.max(hi, o[c]);
				o[c] = Math.pow(Math.min(1, Math.max(0, o[c])), pass.gammaExp);
			}
			if (hi > 1.002)
			{
				cut++;
			}
			else if (hi < 0.02)
			{
				black++;
			}
			lums[i] = o[0] * LUM[0] + o[1] * LUM[1] + o[2] * LUM[2];
			sum += lums[i];
		}
		var q = Math.floor(n / 4);
		var low = lowestSum(lums, q);
		measuredCount++;
		return (measured[key] = { cut: cut / n, black: black / n, mean: sum / n, shadows: low / q });
	}

	function pct(x)
	{
		return (Math.round(x * 1000) / 10).toFixed(1) + "%";
	}

	// The table in the grid's sixth tile: each map with your settings and
	// with its own film.
	function updateSummary()
	{
		MAPS.forEach(function (map)
		{
			var cells = dom.summaryRows[map.id];
			var id = flatOf(map.id, view.spot).key;
			if (!id || !samples[id])
			{
				cells.forEach(function (td) { td.textContent = "…"; });
				return;
			}
			var after = measure(id, passFor(map.id, false));
			var before = measure(id, passFor(map.id, true));
			cells[0].textContent = after.shadows.toFixed(2);
			cells[1].textContent = before.shadows.toFixed(2);
			cells[2].textContent = Math.round(after.cut * 100) + "%";
		});
	}

	function updateNote()
	{
		var id = flatOf(view.map, view.spot).key;
		if (!id || !samples[id])
		{
			dom.note.textContent = "";
			return;
		}
		var before = measure(id, passFor(view.map, true));
		var after = measure(id, passFor(view.map, false));
		var name = mapById(view.map).name + ", " + spotById(view.spot).where + " (start view),";
		dom.note.textContent = name + " with your settings: " + pct(after.cut) + " of the picture cut at white, " +
			pct(after.black) + " near black. Shadows (darkest quarter) " + after.shadows.toFixed(2) +
			", average " + after.mean.toFixed(2) + "; with the map's own film " + before.shadows.toFixed(2) +
			" and " + before.mean.toFixed(2) + " (0 black, 1 white)." +
			(view.clip ? " Marked: pink cut at white, blue near black." : "");
	}

	/* ---------- drawing ---------- */

	function schedule()
	{
		if (frame === 0 && started)
		{
			frame = window.requestAnimationFrame(render);
		}
	}

	// Whether the shown spot is drawn from its 360 degree view (else from
	// its flat start view).
	function cubeShown()
	{
		return pano !== null && view.mode !== "grid" && pano.has(shownId());
	}

	// The shown spot's 360 degree view without sun, when the sunlight is not the map's own.
	function cubeSun()
	{
		var f = sunFactor(view.map);
		var off = offId(shownId());
		return f !== 1 && pano !== null && pano.has(off) ? { key: off, f: f } : null;
	}

	function updateStatus()
	{
		var waiting = view.mode === "grid"
			? MAPS.some(function (m) { return !renderer || !renderer.has(imageId(m.id, view.spot)); })
			: !renderer || !renderer.has(shownId());
		var cube = !waiting && view.mode !== "grid" && cubeLoading[shownId()] === true;
		var sunWait = !waiting && !cube && view.mode !== "grid" && sunFactor(view.map) !== 1 &&
			(cubeShown() ? !cubeSun() && cubeFailed[offId(shownId())] !== true : flatOf(view.map, view.spot).sunPending);
		dom.status.hidden = !waiting && !cube && !sunWait;
		dom.status.textContent = renderer === null && started ? "The preview could not start." :
			(cube ? "Loading the 360° view…" : sunWait ? "Loading the sunlight…" : "Loading the map…");
		var looking = cubeShown();
		dom.stage.classList.toggle("is-pano", looking);
		if (dom.spotHint)
		{
			dom.spotHint.textContent = pano === null ? "Start views only: this browser shows no 360° view (WebGL)." :
				cubeFailed[shownId()] ? "The 360° view could not load; this is its start view." :
				!cubeWanted() ? (TOUCH ? "Touch the picture to load its 360° view, then drag to look around." :
					"Point at the picture to load its 360° view, then drag to look around.") :
				(TOUCH ? "Drag to look around, pinch to zoom." :
				"Drag to look around · Ctrl + wheel to zoom · arrow keys, + and −");
		}
	}

	// The picture at the canvas's own size on the screen, for a sharp one:
	// the 360 degree view at any size, the flat start view never below its own.
	function sizeCanvas(cube)
	{
		var dpr = Math.min(2, window.devicePixelRatio || 1);
		var w = Math.min(2560, Math.max(cube ? 320 : IMAGE_W, Math.round(dom.canvas.clientWidth * dpr)));
		var h = Math.round(w * IMAGE_H / IMAGE_W);
		if (dom.canvas.width !== w || dom.canvas.height !== h)
		{
			dom.canvas.width = w;
			dom.canvas.height = h;
			dom.ctx.imageSmoothingQuality = "high";
		}
	}

	// A tile of All maps at its own size on the screen, between half the
	// picture's size and the whole.
	function sizeTile(tile)
	{
		var dpr = Math.min(2, window.devicePixelRatio || 1);
		var w = Math.min(IMAGE_W, Math.max(IMAGE_W / 2, Math.round(tile.canvas.clientWidth * dpr)));
		var h = Math.round(w * IMAGE_H / IMAGE_W);
		if (tile.canvas.width !== w || tile.canvas.height !== h)
		{
			tile.canvas.width = w;
			tile.canvas.height = h;
			tile.ctx.imageSmoothingQuality = "high";
		}
	}

	function render()
	{
		frame = 0;
		if (!started || dom.panel.hidden || renderer === null)
		{
			updateStatus();
			return;
		}
		updateStatus();
		var id = shownId();
		if (view.mode === "grid")
		{
			MAPS.forEach(function (map)
			{
				var tile = dom.tiles[map.id];
				var tileId = flatOf(map.id, view.spot).key;
				if (!tileId)
				{
					return;
				}
				sizeTile(tile);
				paint(tile.ctx, tileId, passFor(map.id, false), view.clip, tile.canvas.width, tile.canvas.height);
			});
			updateSummary();
		}
		else if (cubeShown())
		{
			// the view, then the film pass over it: before / after share the camera
			sizeCanvas(true);
			var parts = view.mode === "split"
				? [{ pass: passFor(view.map, true), x0: 0, x1: view.split },
					{ pass: passFor(view.map, false), x0: view.split, x1: 1 }]
				: [{ pass: passFor(view.map, false), x0: 0, x1: 1 }];
			dom.ctx.drawImage(pano.draw(id, view.cam, dom.canvas.width, dom.canvas.height, parts, view.clip, cubeSun()),
				0, 0, dom.canvas.width, dom.canvas.height);
		}
		else if (flatOf(view.map, view.spot).key)
		{
			id = flatOf(view.map, view.spot).key;
			sizeCanvas(false);
			var ctx = dom.ctx;
			var W = dom.canvas.width;
			var H = dom.canvas.height;
			if (view.mode === "split")
			{
				paint(ctx, id, passFor(view.map, true), view.clip, W, H);
				var x = Math.round(W * view.split);
				ctx.save();
				ctx.beginPath();
				ctx.rect(x, 0, W - x, H);
				ctx.clip();
				paint(ctx, id, passFor(view.map, false), view.clip, W, H);
				ctx.restore();
			}
			else
			{
				paint(ctx, id, passFor(view.map, false), view.clip, W, H);
			}
		}
		updateNote();
		drawThumbs();
		drawSpotThumbs();
	}

	/* ---------- map images ---------- */

	// A <script> per spot, not fetch(): that also works from disk.
	function loadImage(id, then)
	{
		if (images[id] || loading[id])
		{
			if (then)
			{
				then();
			}
			return;
		}
		loading[id] = true;
		var round = imageRound;
		var done = function ()
		{
			if (round !== imageRound)
			{
				return;                 // let go meanwhile (another tab): asked for again later
			}
			loading[id] = false;
			schedule();
			if (then)
			{
				then();
			}
		};
		var script = document.createElement("script");
		script.src = IMAGE_DIR + id + ".js";
		script.onload = function ()
		{
			var url = window.FILMTWEAK_IMAGES && window.FILMTWEAK_IMAGES[id];
			script.parentNode.removeChild(script);
			if (window.FILMTWEAK_IMAGES)
			{
				delete window.FILMTWEAK_IMAGES[id];     // (the image holds it now)
			}
			if (!url || round !== imageRound)
			{
				done();
				return;
			}
			var img = new Image();
			img.onload = function ()
			{
				if (round !== imageRound)
				{
					return;
				}
				images[id] = img;
				// (a view without sun is only mixed in: flatOf())
				if (renderer !== null && !/_sunoff$/.test(id))
				{
					renderer.upload(id, img);
					takeSample(id, img);
				}
				done();
			};
			img.onerror = done;
			img.src = url;
		};
		script.onerror = function ()
		{
			script.parentNode.removeChild(script);
			done();
		};
		document.head.appendChild(script);
	}

	// Leaving the tab lets the start views go too (a few MB each, decoded and
	// on the graphics card); the ones needed load again, from the browser's
	// cache, when the tab is back. The small samples for the numbers stay.
	function releaseImages()
	{
		imageRound++;
		dropComposites();
		Object.keys(images).forEach(function (id)
		{
			if (renderer !== null)
			{
				renderer.drop(id);
			}
		});
		spotKeys.forEach(function (key)
		{
			if (renderer !== null)
			{
				renderer.drop(key);
			}
		});
		spotKeys = [];
		spotImages = {};
		spotLoading = {};
		images = {};
		loading = {};
		spotKey = "";
		thumbKey = "";
	}

	// The start views needed now, one after another: the shown spot, and in
	// All maps the shown spot on the other maps (the grid and its numbers);
	// only that view shows them, so they load when it opens. The other spots
	// of the shown map (their buttons) come as small copies in one script
	// (loadSpotThumbs); only where that is missing, as start views here.
	function loadImages()
	{
		var order = [shownId()];
		loadSpotThumbs(view.map);
		if (spotFailed[view.map])
		{
			SPOTS.forEach(function (spot) { order.push(imageId(view.map, spot.id)); });
		}
		if (view.mode === "grid")
		{
			MAPS.forEach(function (map) { order.push(imageId(map.id, view.spot)); });
		}
		// with another sunlight, each of them without sun as well
		order = order.concat(order.filter(function (id)
		{
			return sunFactor(id.replace(/_[a-z]+$/, "")) !== 1;
		}).map(offId));
		order = order.filter(function (id, i) { return order.indexOf(id) === i && !images[id]; });
		var next = function ()
		{
			var id = order.shift();
			if (id !== undefined)
			{
				loadImage(id, next);
			}
		};
		next();
	}

	// The face size of the 360 degree views: 2048 as stored, 1024 where
	// memory is short (phones) or the graphics card allows no more.
	function smallDevice()
	{
		return Math.min(window.screen.width, window.screen.height) < 768 ||
			(navigator.deviceMemory !== undefined && navigator.deviceMemory < 4);
	}

	function faceSize()
	{
		return Math.min(pano.maxFace, smallDevice() ? 1024 : 2048);
	}

	// A 360 degree view is 7 to 9 MB to fetch and about 130 MB on the graphics
	// card, and many visits only change values: it loads once it is wanted -
	// the pointer, a finger or the keyboard reaches the picture - or at once
	// where the picture is shown larger than the flat start view holds (a
	// large or dense screen), so nothing is ever shown less sharp than before.
	var wantCube = false;

	function cubeWanted()
	{
		if (wantCube)
		{
			return true;
		}
		var dpr = Math.min(2, window.devicePixelRatio || 1);
		return dom.canvas.clientWidth * dpr > IMAGE_W;
	}

	function askForCube()
	{
		if (!wantCube)
		{
			wantCube = true;
			if (started)
			{
				loadCube();
				schedule();
			}
		}
	}

	// The shown spot's 360 degree view, when it is drawn, and with another
	// sunlight the same view without sun: loaded on demand, the last few kept.
	function loadCube()
	{
		if (pano === null || !cubeWanted())
		{
			return;
		}
		loadCubeOf(shownId());
		if (sunFactor(view.map) !== 1)
		{
			loadCubeOf(offId(shownId()));
		}
	}

	// The six faces' data URLs of a 360 degree view, from its script: then(urls),
	// null when it could not load. A <script>, not fetch(): that also works
	// from disk.
	function fetchCube(id, then)
	{
		var script = document.createElement("script");
		script.src = CUBE_DIR + id + ".js";
		script.onload = function ()
		{
			var urls = window.FILMTWEAK_CUBES && window.FILMTWEAK_CUBES[id];
			script.parentNode.removeChild(script);
			if (window.FILMTWEAK_CUBES)
			{
				delete window.FILMTWEAK_CUBES[id];      // (the data URLs are not needed once on the card)
			}
			then(urls && urls.length === 6 ? urls : null);
		};
		script.onerror = function ()
		{
			script.parentNode.removeChild(script);
			then(null);
		};
		document.head.appendChild(script);
	}

	// A face of a view without sun that is the lit view's face, bit for bit
	// (a place the sun does not reach), is stored once: as this word.
	var SAME_FACE = "same";

	function loadCubeOf(id)
	{
		if (pano === null || view.mode === "grid" || pano.has(id) || cubeLoading[id] || cubeFailed[id])
		{
			if (pano !== null && pano.has(id))
			{
				cubeOrder = cubeOrder.filter(function (k) { return k !== id; }).concat([id]);
			}
			return;
		}
		cubeLoading[id] = true;
		var round = cubeRound;
		var finish = function (ok, dropped)
		{
			if (dropped || round !== cubeRound)
			{
				return;                 // let go meanwhile (another tab): asked for again later
			}
			cubeLoading[id] = false;
			if (!ok)
			{
				pano.drop(id);
				cubeFailed[id] = true;
			}
			else
			{
				cubeOrder = cubeOrder.filter(function (k) { return k !== id; }).concat([id]);
				// the oldest go, never the one shown or its view without sun (a
				// view asked for earlier can arrive after the shown one)
				// with another sunlight only the shown pair (with and without sun): 4 would be ~540 MB
				var keep = sunFactor(view.map) !== 1 ? 2 : (smallDevice() ? 1 : KEEP_CUBES);
				while (cubeOrder.length > keep)
				{
					var shown = shownId();
					var old = cubeOrder.filter(function (k) { return k !== shown && k !== offId(shown); })[0];
					if (old === undefined)
					{
						break;
					}
					cubeOrder = cubeOrder.filter(function (k) { return k !== old; });
					pano.drop(old);
				}
			}
			schedule();
		};
		// onto the card a strip at a time, so the page keeps drawing; the
		// faces are decoded off the page's own thread where the browser can
		// (filmtweaks-360.js)
		var send = function (urls)
		{
			if (round !== cubeRound)
			{
				return;
			}
			try
			{
				pano.upload(id, urls, faceSize(), finish);
			}
			catch (err)
			{
				finish(false);
			}
		};
		fetchCube(id, function (urls)
		{
			if (urls === null)
			{
				finish(false);
				return;
			}
			if (urls.indexOf(SAME_FACE) === -1)
			{
				send(urls);
				return;
			}
			// (the lit view's script is in the browser's cache: it is shown already)
			fetchCube(id.replace(/_sunoff$/, ""), function (lit)
			{
				if (lit === null || lit.indexOf(SAME_FACE) !== -1)
				{
					finish(false);
					return;
				}
				send(urls.map(function (url, i) { return url === SAME_FACE ? lit[i] : url; }));
			});
		});
		schedule();
	}

	// Leaving the tab gives the 360 degree views' memory back (about 130 MB
	// each on the graphics card, two kept); the shown one loads again, from the
	// browser's cache, when the tab is back.
	function releaseCubes()
	{
		if (pano === null)
		{
			return;
		}
		cubeRound++;
		pano.keys().forEach(function (key) { pano.drop(key); });
		Object.keys(cubeLoading).forEach(function (key) { pano.drop(key); });
		cubeOrder = [];
		cubeLoading = {};
	}

	function start()
	{
		if (started)
		{
			return;
		}
		started = true;
		renderer = makeGlRenderer() || makeCpuRenderer();
		pano = window.FilmtweakPano ? window.FilmtweakPano.create(VERTEX_SHADER, FRAGMENT_SHADER) : null;
		if (pano !== null && pano.maxFace < 1024)
		{
			pano = null;
		}
		if (pano !== null)
		{
			dom.stage.tabIndex = 0;
			dom.stage.setAttribute("aria-label", "360° view: arrow keys turn, + and − zoom, Home resets the view");
		}
		loadImages();
		loadCube();
		schedule();
	}

	/* ---------- controls ---------- */

	function makeTip(text)
	{
		var tip = el("span", "mm-tip");
		tip.tabIndex = 0;
		tip.setAttribute("role", "img");
		tip.setAttribute("aria-label", text);
		var icon = el("span", "mm-tip-icon", "i");
		icon.setAttribute("aria-hidden", "true");
		var bubble = el("span", "mm-tip-text", text);
		bubble.setAttribute("aria-hidden", "true");
		tip.appendChild(icon);
		tip.appendChild(bubble);
		return tip;
	}

	function makeBadges(spec)
	{
		var wrap = el("span", "mm-badges");
		if (spec.cheat)
		{
			wrap.appendChild(el("span", "mm-badge is-cheat", "cheat protected"));
			wrap.appendChild(makeTip(CHEAT_TIP));
		}
		if (spec.promod)
		{
			wrap.appendChild(el("span", "mm-badge ft-badge-promod", spec.promod));
			wrap.appendChild(makeTip(spec.promodTip));
		}
		return wrap.childNodes.length > 0 ? wrap : null;
	}

	function makeRowShell(spec)
	{
		var row = el("div", "kf-opt mm-opt ft-opt");
		var head = el("span", "mm-opt-head");
		var label = el("label", "kf-opt-label", spec.label);
		label.title = spec.dvar;
		head.appendChild(label);
		if (spec.tip)
		{
			head.appendChild(makeTip(spec.tip));
		}
		row.appendChild(head);
		var desc = el("p", "kf-opt-desc");
		desc.id = "ft-" + spec.key + "-desc";
		desc.appendChild(el("code", "ft-dvar", spec.dvar));
		desc.appendChild(document.createTextNode(" " + spec.desc));
		return { row: row, label: label, desc: desc };
	}

	function makeNumber(id, spec, label, onValue)
	{
		var input = el("input", "kf-value kf-num ft-num");
		input.id = id;
		input.title = spec.dvar + ", " + rangeText(spec);
		input.setAttribute("aria-label", label);
		var stepper = window.Decimal.attach(input, { min: spec.min, max: spec.max, step: spec.step,
			buttons: true, label: label });
		input.addEventListener("input", function ()
		{
			var value = window.Decimal.parse(input.value);
			if (value === null)
			{
				input.classList.add("is-invalid");
				return;
			}
			input.classList.remove("is-invalid");
			onValue(clamp(spec, value));
		});
		input.addEventListener("blur", function ()
		{
			var typed = window.Decimal.parse(input.value);
			if (input.classList.contains("is-invalid") || (typed !== null && clamp(spec, typed) !== typed))
			{
				setHint(label + " takes a number from " + rangeText(spec) + ".", true);
			}
			input.classList.remove("is-invalid");
			refreshFields();
		});
		return { input: input, node: stepper };
	}

	function makeRow(spec)
	{
		var shell = makeRowShell(spec);
		var row = shell.row;

		if (BOOLS[spec.key] === spec)
		{
			var button = el("button", "ft-switch");
			button.type = "button";
			button.id = "ft-" + spec.key;
			button.setAttribute("role", "switch");
			button.setAttribute("aria-describedby", shell.desc.id);
			button.appendChild(el("span", "ft-switch-track"));
			button.appendChild(el("span", "ft-switch-text"));
			button.addEventListener("click", function ()
			{
				values[spec.key] = values[spec.key] ? 0 : 1;
				changed(spec);
			});
			shell.label.htmlFor = button.id;
			switches[spec.key] = button;
			row.appendChild(button);
			if (SWITCHES_ON.hasOwnProperty(spec.key))
			{
				var off = el("p", "ft-off-hint", "Imported config has filmtweaks disabled. Turn on to see the effect.");
				off.id = "ft-" + spec.key + "-off";
				off.hidden = true;
				offHints[spec.key] = off;
				button.setAttribute("aria-describedby", off.id + " " + shell.desc.id);
				row.appendChild(off);
			}
		}
		else if (TINTS[spec.key] === spec)
		{
			var color = el("input", "kf-color ft-color");
			color.type = "color";
			color.id = "ft-" + spec.key + "-color";
			color.setAttribute("aria-label", spec.label + " color");
			color.addEventListener("input", function () { pickColor(spec, color.value); });
			swatches[spec.key] = color;
			shell.label.htmlFor = color.id;
			row.appendChild(color);
			row.appendChild(el("span", "mm-range-hint", rangeText(spec) + " each"));

			var group = el("span", "ft-rgb");
			fields[spec.key] = [];
			CHANNELS.forEach(function (channel, i)
			{
				var part = el("span", "ft-ch");
				var letter = el("span", "ft-ch-label", channel.charAt(0).toUpperCase());
				letter.setAttribute("aria-hidden", "true");
				part.appendChild(letter);
				var num = makeNumber("ft-" + spec.key + "-" + channel, spec, spec.label + " " + channel, function (v)
				{
					values[spec.key][i] = v;
					changed(spec);
				});
				num.input.setAttribute("aria-describedby", shell.desc.id);
				fields[spec.key].push(num.input);
				part.appendChild(num.node);
				group.appendChild(part);
			});
			row.appendChild(group);
		}
		else
		{
			var num1 = makeNumber("ft-" + spec.key, spec, spec.label, function (v)
			{
				values[spec.key] = v;
				changed(spec);
			});
			num1.input.setAttribute("aria-describedby", shell.desc.id + " ft-" + spec.key + "-range");
			shell.label.htmlFor = num1.input.id;
			fields[spec.key] = num1.input;
			row.appendChild(num1.node);
			var range = el("span", "mm-range-hint", rangeText(spec));
			range.id = "ft-" + spec.key + "-range";
			row.appendChild(range);
		}

		var badges = makeBadges(spec);
		if (badges !== null)
		{
			row.appendChild(badges);
		}
		row.appendChild(shell.desc);
		if (spec.key === "desat")
		{
			dom.desatNote = el("p", "kf-opt-desc ft-live");
			row.appendChild(dom.desatNote);
		}
		return row;
	}

	// Sunlight: Promod's three settings, the value each map gets from it.
	function makeSunRow()
	{
		var shell = makeRowShell(SUN_SPEC);
		var row = shell.row;
		var seg = el("span", "ft-seg ft-sun");
		seg.setAttribute("role", "group");
		seg.setAttribute("aria-label", "Sunlight");
		seg.setAttribute("aria-describedby", shell.desc.id);
		dom.sunButtons = SUN_CHOICES.map(function (choice)
		{
			var b = el("button", "ft-seg-btn", choice.label);
			b.type = "button";
			b.setAttribute("data-sun", choice.id);
			b.setAttribute("aria-pressed", choice.id === sunChoice ? "true" : "false");
			b.addEventListener("click", function ()
			{
				setSun(choice.id);
				setHint("Sunlight " + choice.label + ": in Promod's menu, Graphics, 1. Lighting until it shows " +
					choice.label + ".");
			});
			seg.appendChild(b);
			return b;
		});
		row.appendChild(seg);
		var range = el("span", "mm-range-hint", "0 – 4");
		range.title = "The dvar's range; Promod sets 1.2, the map's own or 0";
		row.appendChild(range);
		dom.sunNow = el("p", "kf-opt-desc ft-live ft-sun-now");
		dom.sunNow.setAttribute("aria-live", "polite");
		row.appendChild(dom.sunNow);
		var badges = makeBadges(SUN_SPEC);
		if (badges !== null)
		{
			row.appendChild(badges);
		}
		row.appendChild(shell.desc);
		return row;
	}

	function choiceOf(id)
	{
		return SUN_CHOICES.filter(function (c) { return c.id === id; })[0] || SUN_CHOICES[1];
	}

	// The texts that say what the sunlight setting does where.
	function updateSunText()
	{
		if (!dom.sunNow)
		{
			return;
		}
		dom.sunButtons.forEach(function (b)
		{
			b.setAttribute("aria-pressed", b.getAttribute("data-sun") === sunChoice ? "true" : "false");
		});
		var map = mapById(view.map);
		var stock = SUN[map.id].stock;
		var label = choiceOf(sunChoice).label;
		dom.sunNow.textContent = !view.promod ?
			"Without Promod every map has its own: " + map.name + " " + fmt(stock) + "." :
			map.name + ": " + fmt(sunValue(map.id)) + (sunChoice === "stock" ? " (its own)" :
				" (its own: " + fmt(stock) + ")") + ", direct sun " +
			(sunFactor(map.id) === 0 ? "off." : "× " + sunFactor(map.id).toFixed(2) + " of the map's own.");
		var how = "Sunlight is not a config line: in Promod's menu choose Graphics, 1. Lighting until it shows " +
			label + ", or press the Toggle Lighting bind under Promod toggles (each press: 1.2, Stock, Off).";
		if (dom.sunConsole)
		{
			dom.sunConsole.textContent = how;
		}
	}

	function setSun(id)
	{
		sunChoice = choiceOf(id).id;
		dropComposites();
		spotKey = "";
		updateSunText();
		if (started)
		{
			loadImages();
			loadCube();
		}
		schedule();
	}

	function hex2(v)
	{
		var s = Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16);
		return s.length < 2 ? "0" + s : s;
	}

	// The swatch shows the tint's color at a strength of at most 1.
	function swatchOf(tint)
	{
		var top = Math.max(1, tint[0], tint[1], tint[2]);
		return "#" + hex2(tint[0] / top) + hex2(tint[1] / top) + hex2(tint[2] / top);
	}

	function pickColor(spec, hex)
	{
		var m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
		if (m === null)
		{
			return;
		}
		var tint = values[spec.key];
		var scale = Math.max(1, tint[0], tint[1], tint[2]);
		values[spec.key] = [1, 2, 3].map(function (i)
		{
			return clamp(spec, round2(parseInt(m[i], 16) / 255 * scale));
		});
		changed(spec, true);
	}

	// Every field from the values; the field being typed in keeps its text.
	function refreshFields(skipSwatch)
	{
		ROWS.forEach(function (spec)
		{
			var key = spec.key;
			if (switches[key])
			{
				var on = values[key] === 1;
				switches[key].setAttribute("aria-checked", on ? "true" : "false");
				switches[key].lastChild.textContent = on ? "1 — on" : "0 — off";
			}
			else if (Array.isArray(fields[key]))
			{
				fields[key].forEach(function (input, i)
				{
					if (document.activeElement !== input || window.Decimal.parse(input.value) !== values[key][i])
					{
						input.value = fmt(values[key][i]);
						input.classList.remove("is-invalid");
					}
					window.Decimal.sync(input);
				});
				if (!skipSwatch)
				{
					swatches[key].value = swatchOf(values[key]);
				}
			}
			else if (fields[key])
			{
				var input = fields[key];
				if (document.activeElement !== input || window.Decimal.parse(input.value) !== values[key])
				{
					input.value = fmt(values[key]);
					input.classList.remove("is-invalid");
				}
				window.Decimal.sync(input);
			}
		});
		var d = values.desat;
		dom.desatNote.textContent = view.promod
			? "On Promod (r_desaturation 0) the game uses " + fmt(d) + " × " + fmt(d) + " = " +
				fmt(Math.round(d * d * 10000) / 10000) + "; the preview does too."
			: "";
		dom.desatNote.hidden = !view.promod;
	}

	// A film value changed: with tweaks off it would not show, so they go on.
	function changed(spec, fromPicker)
	{
		if (spec && spec.film && (values.useTweaks !== 1 || values.enable !== 1) && spec !== BOOLS.enable)
		{
			values.useTweaks = 1;
			values.enable = 1;
			setHint("Turned on r_filmUseTweaks and r_filmTweakEnable, so the change shows.");
		}
		storePerMap();
		refreshFields(fromPicker === true);
		update();
	}

	// The hints under the switches: shown for the switches an import set to
	// 0 (keys in `shown`), gone once the switch is on again.
	function showOffHints(shown)
	{
		Object.keys(offHints).forEach(function (key)
		{
			offHints[key].hidden = !shown[key];
		});
	}

	function update()
	{
		updateSunText();
		Object.keys(offHints).forEach(function (key)
		{
			if (values[key] === 1)
			{
				offHints[key].hidden = true;
			}
		});
		renderOutput();
		renderWarnings();
		markPreset();
		schedule();
	}

	function setValues(next)
	{
		ROWS.forEach(function (spec)
		{
			if (next.hasOwnProperty(spec.key))
			{
				values[spec.key] = Array.isArray(next[spec.key]) ? next[spec.key].slice() : next[spec.key];
			}
		});
		if (!allMaps)
		{
			perMapOwn = true;
		}
		storePerMap();
		refreshFields();
		update();
	}

	/* ---------- presets ---------- */

	// Whether the settings b hold every value preset values a set.
	function sameFilm(a, b)
	{
		return Object.keys(a).every(function (key)
		{
			if (Array.isArray(a[key]))
			{
				return a[key].every(function (x, i) { return Math.abs(x - b[key][i]) < 1e-6; });
			}
			return Math.abs(a[key] - b[key]) < 1e-6;
		});
	}

	// Values of a preset outside the game's limits, as "dvar value" texts.
	// None are today; should one be, applying it says which ones were kept
	// within the limits instead of clamping them silently.
	function presetProblems(preset)
	{
		var out = [];
		ROWS.forEach(function (spec)
		{
			var v = preset.v[spec.key];
			if (v === undefined || BOOLS[spec.key] === spec)
			{
				return;
			}
			(Array.isArray(v) ? v : [v]).forEach(function (x)
			{
				if (!(x >= spec.min && x <= spec.max))
				{
					out.push(spec.dvar + " " + (Array.isArray(v) ? vec(v) : fmt(v)));
				}
			});
		});
		return out;
	}

	function applyPreset(preset)
	{
		var next = {};
		ROWS.forEach(function (spec)
		{
			var v = preset.v[spec.key];
			if (v === undefined)
			{
				return;
			}
			if (BOOLS[spec.key] === spec)
			{
				next[spec.key] = v ? 1 : 0;
			}
			else
			{
				next[spec.key] = Array.isArray(v) ? v.map(function (x) { return clamp(spec, x); }) : clamp(spec, v);
			}
		});
		switchesOn(next, preset.v);
		showOffHints({});
		// no preset sets the sunlight (it is not a config value), so it stays as chosen
		// A preset is for every map, whichever map is shown and whether All
		// maps is on: each map takes the preset's values; a value the preset
		// leaves out (r_gamma, outside the examples) stays as the map had it.
		if (perMap !== null)
		{
			MAPS.forEach(function (map)
			{
				PER_MAP_KEYS.forEach(function (key)
				{
					if (next.hasOwnProperty(key))
					{
						perMap[map.id][key] = Array.isArray(next[key]) ? next[key].slice() : next[key];
					}
				});
			});
		}
		setValues(next);
		var where = " on all " + MAPS.length + " maps";
		var problems = presetProblems(preset);
		setHint(preset.name + " applied" + where + "." + (problems.length ? " Outside the game's limits and " +
			"kept within them: " + problems.join(", ") + "." : ""), problems.length > 0);
	}

	function markPreset()
	{
		PRESETS.forEach(function (preset)
		{
			var on = sameFilm(preset.v, values);
			preset.button.classList.toggle("is-active", on);
			preset.button.setAttribute("aria-pressed", on ? "true" : "false");
		});
	}

	// The seta lines a preset writes: all nine for an example, the others
	// leave r_gamma out.
	function presetLines(preset)
	{
		var withGamma = preset.v.hasOwnProperty("gamma");
		return configPairs(preset.v).filter(function (p) { return withGamma || p[0] !== "r_gamma"; }).map(function (p)
		{
			return "seta " + p[0] + " \"" + p[1] + "\"";
		}).join(String.fromCharCode(10));
	}

	// The values a preset sets and a Copy button for its lines. Shown while
	// the pointer is on the thumbnail or on this box, or the keyboard is on
	// the preset or its Copy button; the values are read out with the preset.
	function presetTip(preset, index)
	{
		var v = preset.v;
		var tip = el("div", "ft-thumb-tip");
		tip.setAttribute("role", "group");
		tip.setAttribute("aria-label", preset.name + " values");
		var table = el("span", "ft-tip-rows");
		table.id = "ft-preset-values-" + index;
		var add = function (label, value, tint)
		{
			table.appendChild(el("span", "ft-tip-label", label));
			var cell = el("span", "ft-tip-value");
			if (tint)
			{
				var dot = el("span", "ft-tip-swatch");
				dot.style.backgroundColor = swatchOf(tint);
				dot.setAttribute("aria-hidden", "true");
				cell.appendChild(dot);
			}
			cell.appendChild(document.createTextNode(value));
			table.appendChild(cell);
		};
		add("Use tweaks", String(v.useTweaks));
		add("Film on", String(v.enable));
		add("Brightness", fmt(v.brightness));
		add("Contrast", fmt(v.contrast));
		add("Desaturation", fmt(v.desat));
		add("Light tint", vec(v.light), v.light);
		add("Dark tint", vec(v.dark), v.dark);
		add("Invert", String(v.invert));
		if (v.hasOwnProperty("gamma"))
		{
			add("Gamma", fmt(v.gamma));
		}
		var head = el("span", "ft-tip-head");
		head.appendChild(el("span", "ft-tip-title", preset.name));
		var copy = el("button", "btn btn-sm ft-tip-copy", "Copy");
		copy.type = "button";
		copy.setAttribute("aria-label", "Copy the lines of " + preset.name);
		var reset = 0;
		copy.addEventListener("click", function (event)
		{
			// The finger that held the preset may let go right over Copy: that
			// click only ends the long press.
			var owner = preset.button;
			if (owner && owner.ftLongPressed)
			{
				owner.ftLongPressed = false;
				event.stopPropagation();
				return;
			}
			var text = presetLines(preset);
			copyText(text).then(function ()
			{
				copy.textContent = "Copied";
				window.clearTimeout(reset);
				reset = window.setTimeout(function ()
				{
					copy.textContent = "Copy";
					if (pinned !== null && pinned.contains(copy))
					{
						unpin();
					}
				}, 1500);
				setHint(preset.name + ": " + text.split(String.fromCharCode(10)).length + " config lines copied" +
					(preset.v.hasOwnProperty("gamma") ? "." : " (r_gamma left out)."));
			}, function ()
			{
				setHint("Could not copy — apply the preset and copy the console commands.", true);
			});
		});
		head.appendChild(copy);
		tip.appendChild(head);
		tip.appendChild(table);
		tip.appendChild(el("span", "ft-tip-note", v.useTweaks !== 1 ?
			"With tweaks off the values do not show: every map keeps its own film." :
			(v.hasOwnProperty("gamma") ? "Sets r_gamma too." : "r_gamma stays as you set it.")));
		return tip;
	}

	// The keyboard opens a preset's tooltip: Tab onto the preset shows it,
	// Tab again reaches its Copy button, Escape closes it. A class rather
	// than :has(:focus-visible), which browsers do not always update as the
	// focus moves.
	function wireTipFocus(item)
	{
		var keyboard = function (target)
		{
			try
			{
				return target.matches(":focus-visible");
			}
			catch (err)
			{
				return true;
			}
		};
		item.addEventListener("focusin", function (event)
		{
			item.classList.toggle("is-focus", keyboard(event.target));
		});
		item.addEventListener("focusout", function (event)
		{
			if (!item.contains(event.relatedTarget))
			{
				item.classList.remove("is-focus");
			}
		});
		item.addEventListener("keydown", function (event)
		{
			if (event.key === "Escape" && item.classList.contains("is-focus"))
			{
				item.classList.remove("is-focus");
				event.stopPropagation();
			}
		});
	}

	// Touch screens have no hover: holding a preset opens its tooltip and
	// keeps it open; letting go then does not apply the preset. A tap
	// outside closes it, and so does a copy. A short tap still applies.
	var LONG_PRESS_MS = 350;
	var MOVE_LIMIT = 10;
	var pinned = null;          // the item whose tooltip a long press opened

	function unpin()
	{
		if (pinned !== null)
		{
			pinned.classList.remove("is-pinned");
			pinned = null;
		}
	}

	// A short tick when a long press opens a tooltip. The Vibration API where
	// there is one (Android browsers); Safari has none, but since iOS 18 it
	// ticks when a switch checkbox is toggled through its label, so a hidden
	// one is toggled there. Phones without either simply stay still.
	var VIBRATE_MS = 10;
	var hapticLabel = null;

	function hapticTick()
	{
		if (typeof navigator.vibrate === "function")
		{
			try
			{
				navigator.vibrate(VIBRATE_MS);
			}
			catch (err)
			{
				// no vibration, nothing else changes
			}
			return;
		}
		try
		{
			if (hapticLabel === null)
			{
				hapticLabel = el("label", "ft-haptic");
				hapticLabel.setAttribute("aria-hidden", "true");
				var input = el("input");
				input.type = "checkbox";
				input.setAttribute("switch", "");
				input.tabIndex = -1;
				hapticLabel.appendChild(input);
				document.body.appendChild(hapticLabel);
			}
			hapticLabel.click();
		}
		catch (err)
		{
			// no tick, nothing else changes
		}
	}

	function wireLongPress(item, button)
	{
		var timer = 0;
		var start = null;
		var cancel = function ()
		{
			window.clearTimeout(timer);
			start = null;
		};
		button.addEventListener("pointerdown", function (event)
		{
			if (event.pointerType === "mouse")
			{
				return;
			}
			// a long press that no click followed must not swallow this one
			button.ftLongPressed = false;
			start = [event.clientX, event.clientY];
			window.clearTimeout(timer);
			timer = window.setTimeout(function ()
			{
				start = null;
				unpin();
				item.classList.add("is-pinned");
				pinned = item;
				button.ftLongPressed = true;
				hapticTick();
			}, LONG_PRESS_MS);
		});
		button.addEventListener("pointermove", function (event)
		{
			if (start !== null && Math.abs(event.clientX - start[0]) + Math.abs(event.clientY - start[1]) > MOVE_LIMIT)
			{
				cancel();
			}
		});
		["pointerup", "pointercancel", "pointerleave"].forEach(function (type)
		{
			button.addEventListener(type, cancel);
		});
		// The browser's own long-press menu would cover the tooltip.
		button.addEventListener("contextmenu", function (event)
		{
			if (event.pointerType !== "mouse" && (button.ftLongPressed || start !== null))
			{
				event.preventDefault();
			}
		});
	}

	function buildPresets()
	{
		document.addEventListener("pointerdown", function (event)
		{
			if (pinned !== null && !pinned.contains(event.target))
			{
				unpin();
			}
		}, true);
		document.addEventListener("keydown", function (event)
		{
			if (event.key === "Escape")
			{
				unpin();
			}
		});

		dom.presets.appendChild(el("p", "ft-presets-touch", "Hold a preset to see its values and copy its lines."));

		PRESETS.forEach(function (preset)
		{
			var index = PRESETS.indexOf(preset);
			var item = el("div", "ft-preset-item");
			var button = el("button", "sb-preset ft-preset");
			button.type = "button";
			button.setAttribute("aria-pressed", "false");
			var thumb = el("canvas", "ft-preset-thumb");
			thumb.width = THUMB_W;
			thumb.height = THUMB_H;
			thumb.setAttribute("aria-hidden", "true");
			preset.ctx = thumb.getContext("2d");
			preset.ctx.imageSmoothingQuality = "high";
			var wrap = el("span", "ft-thumb");
			wrap.appendChild(thumb);
			button.setAttribute("aria-describedby", "ft-preset-values-" + index);
			button.appendChild(wrap);
			button.appendChild(el("span", "ft-preset-name", preset.name));
			button.appendChild(el("span", "ft-preset-desc", preset.desc));
			button.addEventListener("click", function ()
			{
				if (button.ftLongPressed)
				{
					button.ftLongPressed = false;
					return;
				}
				// With its tooltip open, a tap on the preset itself (its
				// thumbnail is what the tooltip leaves in view) only closes it.
				if (pinned === item)
				{
					unpin();
					return;
				}
				unpin();
				applyPreset(preset);
			});
			preset.button = button;
			item.appendChild(button);
			var tip = presetTip(preset, index);
			item.appendChild(tip);
			// An open tooltip covers its preset's text on a phone: a tap on it
			// (anywhere but Copy) closes it. The click that ends the long
			// press itself may land here too; that one is let go.
			tip.addEventListener("click", function (event)
			{
				if (button.ftLongPressed)
				{
					button.ftLongPressed = false;
					return;
				}
				if (pinned === item && !event.target.closest(".ft-tip-copy"))
				{
					unpin();
				}
			});
			wireTipFocus(item);
			wireLongPress(item, button);
			dom.presets.appendChild(item);
		});
	}

	// Each preset on the shown map, with its own r_gamma (an example) or the
	// map's (the others), the sunlight and the switches under the preview. Drawn while the
	// list is open, again only when one of those changes: the presets
	// themselves never do.
	var THUMB_W = 192;
	var THUMB_H = 103;
	var THUMB_BUDGET_MS = 5;    // time for thumbnails in one frame
	var thumbKey = "";
	var thumbQueue = [];        // the presets whose thumbnail is still to be drawn for thumbKey

	function drawThumbs()
	{
		var map = mapById(view.map);
		// the start view with the chosen sunlight, as the spot buttons use it
		var id = flatOf(view.map, view.spot).key || shownId();
		if (!dom.presetsBox.open || renderer === null || !renderer.has(id))
		{
			return;
		}
		var key = [id, values.gamma, view.promod, view.gamma].join("|");
		if (key !== thumbKey)
		{
			thumbKey = key;
			thumbQueue = PRESETS.slice();
		}
		// A few per frame, so a change that redraws them all (r_gamma, a switch
		// under the preview) never holds the preview itself up: copying each
		// out of the WebGL canvas takes Firefox several milliseconds.
		var clock = window.performance && window.performance.now ? window.performance : null;
		var t0 = clock ? clock.now() : 0;
		while (thumbQueue.length > 0)
		{
			var preset = thumbQueue.shift();
			var settings = switchesOn(copyKeys(preset.v, allKeys()), preset.v);
			if (!settings.hasOwnProperty("gamma"))
			{
				settings.gamma = values.gamma;
			}
			var pass = passWith(settings, map, settings.useTweaks === 1);
			paint(preset.ctx, id, pass, false, THUMB_W, THUMB_H);
			if (clock === null || clock.now() - t0 > THUMB_BUDGET_MS)
			{
				break;
			}
		}
		if (thumbQueue.length > 0)
		{
			schedule();
		}
	}

	// The spots' buttons: each start view with your settings.
	var SPOT_W = 128;
	var SPOT_H = 69;
	var spotKey = "";

	function drawSpotThumbs()
	{
		if (renderer === null || !dom.spotButtons)
		{
			return;
		}
		var pass = passFor(view.map, false);
		var have = SPOTS.map(function (spot) { return spotThumbOf(view.map, spot.id) || "-"; }).join(",");
		var key = [view.map, have, JSON.stringify(pass)].join("|");
		if (key === spotKey)
		{
			return;
		}
		spotKey = key;
		SPOTS.forEach(function (spot, i)
		{
			var id = spotThumbOf(view.map, spot.id);
			var ctx = dom.spotButtons[i].ctx;
			if (id)
			{
				paint(ctx, id, pass, false, SPOT_W, SPOT_H);
			}
			else
			{
				ctx.fillStyle = "#222222";
				ctx.fillRect(0, 0, SPOT_W, SPOT_H);
			}
		});
	}

	/* ---------- randomize, fine-tune ---------- */

	function rand(lo, hi)
	{
		return lo + Math.random() * (hi - lo);
	}

	// A random look that stays playable: contrast and brightness are drawn
	// together, so the picture does not end up near black or white.
	function randomize()
	{
		var c = round2(rand(1, 2));
		var offset = rand(-0.08, 0.14);
		var tint = function (lo, hi) { return [round2(rand(lo, hi)), round2(rand(lo, hi)), round2(rand(lo, hi))]; };
		setValues({ useTweaks: 1, enable: 1, invert: 0, contrast: c,
			brightness: round2(clamp(SCALARS.brightness, offset - 0.5 + 0.5 * c)),
			desat: round2(rand(0, 0.35)), light: tint(0.85, 1.3), dark: tint(0.75, 1.45) });
		setHint("Random settings.");
	}

	// Small steps around the current settings.
	function fineTune()
	{
		var j = function (spec, value, size) { return clamp(spec, round2(value + rand(-size, size))); };
		setValues({ useTweaks: 1, enable: 1,
			contrast: j(SCALARS.contrast, values.contrast, 0.06),
			brightness: j(SCALARS.brightness, values.brightness, 0.03),
			desat: j(SCALARS.desat, values.desat, 0.04),
			light: values.light.map(function (x) { return j(TINTS.light, x, 0.04); }),
			dark: values.dark.map(function (x) { return j(TINTS.dark, x, 0.04); }) });
		setHint("Fine-tuned around your settings.");
	}

	/* ---------- output ---------- */

	function vec(v)
	{
		return v.map(fmt).join(" ");
	}

	// The order of the game's own config_mp.cfg: by name.
	function configPairs(v)
	{
		return [
			["r_filmTweakBrightness", fmt(v.brightness)],
			["r_filmTweakContrast", fmt(v.contrast)],
			["r_filmTweakDarkTint", vec(v.dark)],
			["r_filmTweakDesaturation", fmt(v.desat)],
			["r_filmTweakEnable", String(v.enable)],
			["r_filmTweakInvert", String(v.invert)],
			["r_filmTweakLightTint", vec(v.light)],
			["r_filmUseTweaks", String(v.useTweaks)],
			["r_gamma", fmt(v.gamma)]
		];
	}

	function renderOutput()
	{
		dom.output.textContent = configPairs(values).map(function (p)
		{
			return "seta " + p[0] + " \"" + p[1] + "\"";
		}).join("\n");
		renderPerMapOutput();
	}

	// One bind per map: its six values and its name in the console, e.g.
	// bind F3 "r_filmTweakBrightness 0.18;...;r_gamma 1.2;echo ^8[Crash^8]^7"
	// No quotes inside: the game joins the words after a dvar name
	// (Dvar_GetCombinedString), so a tint needs none.
	var BIND_ORDER = [["r_filmTweakBrightness", "brightness"], ["r_filmTweakContrast", "contrast"],
		["r_filmTweakDarkTint", "dark"], ["r_filmTweakDesaturation", "desat"],
		["r_filmTweakLightTint", "light"], ["r_gamma", "gamma"]];

	// Whatever goes into a bind can never end it early or split it: no
	// quotes, semicolons or line breaks, single spaces.
	function bindSafe(text)
	{
		return String(text).replace(/["';\r\n\t]/g, "").replace(/ {2,}/g, " ").trim();
	}

	// What the console shows when a bind runs: ^8[^9NAME^8]^7. The default
	// name is the map's in upper case, spaces as "_" (one function for every
	// map and the all-maps bind, so a new map needs nothing here); a name of
	// your own is kept as written, cleaned by cleanName().
	var ALL_MAPS_NAME = "All maps";

	function defaultName(displayName)
	{
		return String(displayName).toUpperCase().replace(/\s+/g, "_");
	}

	// What a name in a bind may hold: letters, numbers, spaces, _ - . and the
	// color codes ^0 to ^9. Quotes, semicolons and line breaks would end
	// the bind or its command, so they go with everything else.
	var NAME_MAX = 40;
	var CONSOLE_MAX = 255;      // the console's input line (cl_keys.cpp: 256 with the end)

	function cleanName(text)
	{
		// cut to 40 first, so a ^ the cut leaves without its digit goes too
		return String(text).replace(/[\r\n\t]/g, " ").replace(/[^A-Za-z0-9 _.\-^]/g, "")
			.replace(/\s+/g, " ").trim().slice(0, NAME_MAX).replace(/\^(?![0-9])/g, "").trim();
	}

	// The name a bind shows: your own, else the default.
	function nameOf(own, displayName)
	{
		return cleanName(own) || defaultName(displayName);
	}

	function bindLabel(name)
	{
		return "^8[^9" + name + "^8]^7";
	}

	function bindLine(settings, key, name)
	{
		var parts = BIND_ORDER.map(function (p)
		{
			var value = settings[p[1]];
			return bindSafe(p[0] + " " + (Array.isArray(value) ? vec(value) : fmt(value)));
		});
		parts.push(bindSafe("echo " + bindLabel(name)));
		return "bind " + bindSafe(key).replace(/ /g, "") + " \"" + parts.join(";") + "\"";
	}

	// A Promod toggle's bind: the menu response, then its name in the console.
	function toggleLine(t)
	{
		return "bind " + bindSafe(t.key).replace(/ /g, "") + " \"" + bindSafe("openScriptMenu quickpromodgfx " +
			t.response) + ";" + bindSafe("echo " + bindLabel(t.name)) + "\"";
	}

	// Every bind that is written: the Promod toggles that are on, then the
	// filmtweak bind(s) - the order of Copy all binds.
	function allBinds()
	{
		var list = TOGGLES.filter(function (t) { return t.on; }).map(function (t)
		{
			return { key: t.key, who: t.title, field: t.field, line: toggleLine(t), toggle: true };
		});
		if (allMaps)
		{
			list.push({ key: allKey, who: "the filmtweak bind", field: dom.allKeyField,
				line: bindLine(values, allKey, nameOf(allName, ALL_MAPS_NAME)) });
		}
		else
		{
			MAPS.forEach(function (map)
			{
				list.push({ key: keys[map.id], who: map.name, field: dom.keyFields[map.id],
					line: bindLine(settingsFor(map.id), keys[map.id], nameOf(names[map.id], map.name)) });
			});
		}
		return list;
	}

	// Two binds on one key: the later one replaces the earlier one.
	function duplicateKeys(list)
	{
		var byKey = {};
		list.forEach(function (b)
		{
			var k = b.key.toLowerCase();
			(byKey[k] = byKey[k] || []).push(b);
		});
		return Object.keys(byKey).filter(function (k) { return byKey[k].length > 1; }).map(function (k)
		{
			return { key: byKey[k][0].key, binds: byKey[k] };
		});
	}

	function renderPerMapOutput()
	{
		var list = allBinds();
		var toggles = list.filter(function (b) { return b.toggle === true; });
		var films = list.filter(function (b) { return toggles.indexOf(b) === -1; });
		var nl = String.fromCharCode(10);
		dom.permapOutput.textContent = films.map(function (b) { return b.line; }).join(nl);
		if (dom.togglesOutput)
		{
			dom.togglesOutput.textContent = toggles.map(function (b) { return b.line; }).join(nl);
			dom.togglesOutput.hidden = toggles.length === 0;
		}
		// keys used twice, among the binds that are written
		var dups = duplicateKeys(list);
		var bad = [];
		dups.forEach(function (d) { d.binds.forEach(function (b) { bad.push(b.field); }); });
		var fields = TOGGLES.map(function (t) { return t.field; }).concat([dom.allKeyField])
			.concat(MAPS.map(function (map) { return dom.keyFields[map.id]; }));
		fields.forEach(function (f)
		{
			if (f)
			{
				f.classList.toggle("is-invalid", bad.indexOf(f) !== -1 || f.ftBadKey === true);
			}
		});
		// a bind the console cannot take in one line still works from the config
		var long = list.filter(function (b) { return b.line.length > CONSOLE_MAX; }).map(function (b)
		{
			return (allMaps && !b.toggle ? "The filmtweak bind" : "The bind of " + b.who) + " has " + b.line.length + " characters, more than the console's " +
				CONSOLE_MAX + ": put it into your config instead of the console.";
		});
		dom.permapWarn.textContent = dups.map(function (d)
		{
			return d.key + " is the key of " + d.binds.map(function (b) { return b.who; }).join(" and ") +
				": only the last of these binds stays. Give each a key of its own.";
		}).concat(long).join(" ");
		dom.permapWarn.hidden = dups.length === 0 && long.length === 0;
	}

	// The Promod toggles under the filmtweak binds: on / off, key, what it does.
	function buildToggles()
	{
		TOGGLES.forEach(function (t)
		{
			var row = el("div", "ft-toggle");
			var head = el("div", "ft-keyrow");
			var on = el("label", "ft-toggle-on");
			var box = el("input");
			box.type = "checkbox";
			box.checked = t.on;
			box.setAttribute("aria-label", t.title + " bind on");
			box.addEventListener("change", function ()
			{
				t.on = box.checked;
				t.field.disabled = !t.on;
				renderPerMapOutput();
			});
			on.appendChild(box);
			on.appendChild(el("span", "ft-toggle-name", t.title));
			head.appendChild(on);
			var field = makeKeyField("Key", "Bind key for " + t.title,
				function () { return t.key; }, function (key) { t.key = key; });
			t.field = field.input;
			head.appendChild(field.label);
			var badges = el("span", "mm-badges");
			badges.appendChild(el("span", "mm-badge ft-badge-promod", "Promod only"));
			badges.appendChild(makeTip(TOGGLE_TIP));
			head.appendChild(badges);
			row.appendChild(head);
			row.appendChild(el("p", "ft-import-label ft-toggle-desc", t.desc));
			dom.toggles.appendChild(row);
		});
	}

	function renderWarnings()
	{
		var list = [];
		if (values.invert === 1 && view.promod)
		{
			list.push(["is-block", "Blocked by Promod: r_filmTweakInvert 1. Promod sets it back to 0 and blocks the " +
				"screen with \"SET R_FILMTWEAKINVERT TO 0\" while it is not. The preview shows it at 0; switch " +
				"Promod off above the preview to see the negative."]);
		}
		if (values.useTweaks === 1 && values.enable === 0)
		{
			list.push(["is-info", "Film off: with r_filmTweakEnable 0 the maps lose their own color grading too, " +
				"so they look flatter than stock."]);
		}
		if (values.useTweaks === 0)
		{
			list.push(["is-info", "Tweaks off: the preview shows each map with its own film colors. Change a " +
				"value, or switch Use tweaks on, to see yours."]);
		}
		dom.warn.textContent = "";
		list.forEach(function (w)
		{
			dom.warn.appendChild(el("p", "ft-warn-line " + w[0], w[1]));
		});
		dom.warn.hidden = list.length === 0;
	}

	/* ---------- import ---------- */

	var BY_DVAR = {};
	ROWS.forEach(function (spec) { BY_DVAR[spec.dvar.toLowerCase()] = spec; });

	// Lines as they come: seta / set / none, quoted or not, decimal commas,
	// several on a line split by ";", or inside a bind line. Comments are
	// taken out first, as the game does: // to the end of its command (the next
	// ; outside quotes), and block comments.
	var IMPORT_RE = /\b(r_filmTweak(?:Brightness|Contrast|DarkTint|Desaturation|Enable|Invert|LightTint)|r_filmUseTweaks|r_gamma|r_lightTweakSunLight)\b[ \t"]+([^";\r\n]*)/gi;

	function withoutComments(text)
	{
		return text.split(/\r\n|\r|\n/).map(function (line)
		{
			var out = "";
			var quotes = 0;
			var comment = false;
			for (var i = 0; i < line.length; i++)
			{
				var c = line.charAt(i);
				if (c === '"')
				{
					quotes++;
				}
				if (c === ";" && quotes % 2 === 0)
				{
					comment = false;
				}
				else if (!comment && quotes % 2 === 0 && c === "/" && line.charAt(i + 1) === "*")
				{
					var end = line.indexOf("*/", i + 2);
					i = end === -1 ? line.length : end + 1;
					out += " ";
					continue;
				}
				else if (!comment && quotes % 2 === 0 && c === "/" && line.charAt(i + 1) === "/")
				{
					comment = true;
				}
				if (!comment)
				{
					out += c;
				}
			}
			return out;
		}).join("\n");
	}

	// "1 0.9 0.8", "1,0.9,0.8" or with decimal commas "1,1 0,9 0,8"; a fourth
	// number is left over, as the game reads three (sscanf).
	function tintParts(raw)
	{
		var words = raw.trim().split(/\s+/).filter(Boolean);
		if (words.length === 1)
		{
			words = words[0].split(",").filter(Boolean);
		}
		else
		{
			words = words.map(function (w) { return w.replace(/,$/, ""); });
		}
		return words.slice(0, 3).map(numberOf);
	}

	// A number as the import takes it: a point or a comma, an exponent too.
	function numberOf(text)
	{
		var t = String(text).trim().replace(/,/g, ".");
		if (/^[+-]?(\d+(\.\d*)?|\.\d+)[eE][+-]?\d+$/.test(t))
		{
			var e = Number(t);
			return isFinite(e) ? e : null;
		}
		return window.Decimal.parse(t);
	}

	function importText(text)
	{
		text = withoutComments(text);
		var next = {};
		var found = [];
		var bad = [];
		var clamped = [];
		var m;
		var sun = null;             // Promod's sunlight setting the lines give, if any
		var sunOther = null;        // a sunlight Promod cannot set
		IMPORT_RE.lastIndex = 0;
		while ((m = IMPORT_RE.exec(text)) !== null)
		{
			var raw = m[2].trim();
			if (m[1].toLowerCase() === "r_lighttweaksunlight")
			{
				// 1.2, 0 or the shown map's own value: Promod's three settings
				var sv = numberOf(raw);
				if (sv === null)
				{
					bad.push(SUN_SPEC.dvar);
					continue;
				}
				sun = Math.abs(sv - 1.2) < 1e-6 ? "1.2" : sv === 0 ? "off" :
					Math.abs(sv - SUN[view.map].stock) < 1e-6 ? "stock" : null;
				sunOther = sun === null ? fmt(sv) : null;
				if (found.indexOf(SUN_SPEC.dvar) === -1)
				{
					found.push(SUN_SPEC.dvar);
				}
				continue;
			}
			var spec = BY_DVAR[m[1].toLowerCase()];
			var value = null;
			if (TINTS[spec.key] === spec)
			{
				var parts = tintParts(raw);
				if (parts.length === 3 && parts.every(function (x) { return x !== null; }))
				{
					value = parts.map(function (x) { return clamp(spec, x); });
					if (value.some(function (x, i) { return x !== parts[i]; }))
					{
						clamped.push(spec.dvar);
					}
				}
			}
			else if (BOOLS[spec.key] === spec)
			{
				var b = numberOf(raw);
				value = b === null ? null : (b !== 0 ? 1 : 0);
			}
			else
			{
				var n = numberOf(raw);
				if (n !== null)
				{
					value = clamp(spec, n);
					if (value !== n)
					{
						clamped.push(spec.dvar);
					}
				}
			}
			if (value === null)
			{
				bad.push(spec.dvar);
				continue;
			}
			next[spec.key] = value;
			if (found.indexOf(spec.dvar) === -1)
			{
				found.push(spec.dvar);
			}
		}
		if (found.length === 0)
		{
			setHint(bad.length ? "No usable value: " + bad.join(", ") + "." :
				"No filmtweak dvars found. Paste lines such as r_filmTweakContrast \"1.8\".", true);
			return false;
		}
		if (Object.keys(next).length > 0)
		{
			var imported = {};
			Object.keys(next).forEach(function (key) { imported[key] = true; });
			switchesOn(next, imported);
			var off = {};
			Object.keys(SWITCHES_ON).forEach(function (key) { off[key] = imported[key] === true && next[key] === 0; });
			setValues(next);
			showOffHints(off);
		}
		if (sun !== null)
		{
			setSun(sun);
		}
		var msg = "Imported " + found.length + (found.length === 1 ? " dvar" : " dvars") + ".";
		if (sunOther !== null)
		{
			msg += " r_lightTweakSunLight " + sunOther + ": Promod sets only 1.2, Stock (" +
				mapById(view.map).name + " " + fmt(SUN[view.map].stock) + ") or Off; kept " +
				choiceOf(sunChoice).label + ".";
		}
		if (clamped.length)
		{
			// (the game does not clamp: Dvar_SetVariant refuses the value and keeps the old one)
			msg += " Outside the game's limits, where the game ignores the line as written; shown at the " +
				"nearest allowed value: " + clamped.join(", ") + ".";
		}
		if (bad.length)
		{
			msg += " Not a usable value: " + bad.join(", ") + ".";
		}
		setHint(msg, clamped.length > 0 || bad.length > 0 || sunOther !== null);
		return true;
	}

	/* ---------- link ---------- */

	var SHORT = { useTweaks: "u", enable: "e", brightness: "b", contrast: "c", desat: "d", invert: "i",
		light: "l", dark: "k", gamma: "g" };

	function stateText()
	{
		var parts = ["m=" + view.map.replace(/^mp_/, ""), "s=" + view.spot, "sun=" + sunChoice];
		ROWS.forEach(function (spec)
		{
			var v = values[spec.key];
			parts.push(SHORT[spec.key] + "=" + (Array.isArray(v) ? v.map(fmt).join(",") : fmt(v)));
		});
		return parts.join("&");
	}

	// #cod4/filmtweaks/m=crash&b=0.18&... ; the tab bar only reads the part
	// before the second slash.
	function readLink()
	{
		var hash = String(window.location.hash);
		var at = hash.toLowerCase().indexOf(TAB_LINK + "/");
		if (at !== 0)
		{
			return false;
		}
		var text = hash.slice(TAB_LINK.length + 1);
		try
		{
			text = decodeURIComponent(text);
		}
		catch (err)
		{
			return false;
		}
		var next = {};
		var map = null;
		var spot = null;
		var sun = null;
		text.split("&").forEach(function (pair)
		{
			var eq = pair.indexOf("=");
			if (eq < 1)
			{
				return;
			}
			var name = pair.slice(0, eq).toLowerCase();
			var raw = pair.slice(eq + 1);
			if (name === "m")
			{
				map = mapById("mp_" + raw.toLowerCase());
				return;
			}
			if (name === "s")
			{
				spot = spotById(raw.toLowerCase());
				return;
			}
			if (name === "sun")
			{
				sun = choiceOf(raw.toLowerCase()).id;
				return;
			}
			ROWS.forEach(function (spec)
			{
				if (SHORT[spec.key] !== name)
				{
					return;
				}
				if (TINTS[spec.key] === spec)
				{
					var parts = raw.split(",").map(window.Decimal.parse);
					if (parts.length === 3 && parts.every(function (x) { return x !== null; }))
					{
						next[spec.key] = parts.map(function (x) { return clamp(spec, x); });
					}
				}
				else
				{
					var n = window.Decimal.parse(raw);
					if (n !== null)
					{
						next[spec.key] = BOOLS[spec.key] === spec ? (n !== 0 ? 1 : 0) : clamp(spec, n);
					}
				}
			});
		});
		if (map !== null)
		{
			selectMap(map.id);
		}
		if (spot !== null)
		{
			selectSpot(spot.id);
		}
		if (sun !== null)
		{
			setSun(sun);
		}
		setValues(next);
		return true;
	}

	function copyLink()
	{
		var link = TAB_LINK + "/" + stateText();
		try
		{
			window.history.replaceState(null, "", link);
		}
		catch (err)
		{
			// pages from disk may refuse it; the copied link is what counts
		}
		var url = String(window.location.href).split("#")[0] + link;
		copyText(url).then(function ()
		{
			setHint("Link copied: it opens this tab with these film values, this map, spot and sunlight " +
				"(not the per-map setup, keys or names).");
		}, function ()
		{
			setHint("Could not copy — the link is in the address bar now.", true);
		});
	}

	/* ---------- per-map setup ---------- */

	// With All maps off, the fields show the shown map's own values; every
	// change is kept for that map.
	function storePerMap()
	{
		if (!allMaps && perMap !== null)
		{
			perMap[view.map] = copyKeys(values, PER_MAP_KEYS);
		}
	}

	function loadPerMap(id)
	{
		PER_MAP_KEYS.forEach(function (key)
		{
			values[key] = Array.isArray(perMap[id][key]) ? perMap[id][key].slice() : perMap[id][key];
		});
	}

	// On: the shown map's values become the values of every map, and further
	// changes go to all of them. Off: each map has its own values again, as
	// they were before - or, while no map has values of its own yet (All maps
	// is on when the tab opens), every map starts from the shared values.
	function setAllMaps(on)
	{
		if (on && !allMaps)
		{
			storePerMap();
			allMaps = true;
		}
		else if (!on && allMaps)
		{
			allMaps = false;
			if (!perMapOwn)
			{
				MAPS.forEach(function (map) { perMap[map.id] = copyKeys(values, PER_MAP_KEYS); });
			}
			loadPerMap(view.map);
			refreshFields();
		}
		dom.allmapsToggle.setAttribute("aria-checked", allMaps ? "true" : "false");
		dom.allmapsState.textContent = allMaps ? "On: one bind, the same values on every map." :
			"Off: one bind per map, each with its own values.";
		dom.permapKeys.hidden = allMaps;
		dom.allmapsKey.hidden = !allMaps;
		update();
	}

	// A key field: one word without quotes or semicolons; anything else
	// keeps the last good key.
	function makeKeyField(labelText, ariaLabel, get, set)
	{
		var label = el("label", "ft-key");
		label.appendChild(el("span", "ft-key-name", labelText));
		var input = el("input", "kf-key");
		input.type = "text";
		input.value = get();
		input.spellcheck = false;
		input.autocomplete = "off";
		input.setAttribute("aria-label", ariaLabel);
		input.title = "A key name as the game writes it: F1, KP_END, MOUSE4, x";
		input.addEventListener("input", function ()
		{
			var key = input.value.trim();
			var ok = /^[^\s"';]+$/.test(key);
			input.ftBadKey = !ok;
			input.classList.toggle("is-invalid", !ok);
			if (ok)
			{
				set(key);
			}
			renderPerMapOutput();
		});
		input.addEventListener("blur", function ()
		{
			if (input.ftBadKey)
			{
				input.ftBadKey = false;
				input.value = get();
				input.classList.remove("is-invalid");
				setHint("A bind key is one word without quotes or semicolons. Kept " + get() + ".", true);
				renderPerMapOutput();
			}
		});
		label.appendChild(input);
		return { label: label, input: input };
	}

	// A name field: the name the console shows when the bind runs, the
	// default in it to start with and back with its reset button. The bind
	// line follows every key press; leaving the field shows the name as the
	// bind writes it (cleaned, or the default when empty).
	function makeNameField(displayName, get, set)
	{
		var def = defaultName(displayName);
		var label = el("label", "ft-key ft-name");
		label.appendChild(el("span", "ft-key-name", "Name"));
		var input = el("input", "kf-key ft-name-input");
		input.type = "text";
		input.value = get() || def;
		input.placeholder = def;
		input.maxLength = NAME_MAX;
		input.spellcheck = false;
		input.autocomplete = "off";
		input.setAttribute("aria-label", "Console name of the " + displayName + " bind");
		input.title = "Shown in the console when the bind runs, as ^8[^9NAME^8]^7: letters, numbers, " +
			"spaces, _ - . and color codes ^0 to ^9. Empty: " + def + ".";
		input.addEventListener("input", function ()
		{
			set(input.value);
			renderPerMapOutput();
		});
		input.addEventListener("blur", function ()
		{
			var typed = input.value.trim();
			var clean = cleanName(input.value);
			if (typed !== "" && clean !== typed)
			{
				setHint("A bind's name keeps letters, numbers, spaces, _ - . and color codes ^0 to ^9: " +
					(clean || def) + ".", true);
			}
			input.value = clean || def;
			set(clean === def ? "" : clean);
			renderPerMapOutput();
		});
		var reset = el("button", "btn btn-sm ft-name-reset", "↺");
		reset.type = "button";
		reset.title = "Back to " + def;
		reset.setAttribute("aria-label", "Name of the " + displayName + " bind back to " + def);
		reset.addEventListener("click", function ()
		{
			input.value = def;
			set("");
			renderPerMapOutput();
		});
		label.appendChild(input);
		var wrap = el("span", "ft-name-wrap");
		wrap.appendChild(label);
		wrap.appendChild(reset);
		return { wrap: wrap, input: input };
	}

	// Per map a row: its key and its name; the all-maps bind the same once.
	function buildPerMap()
	{
		dom.keyFields = {};
		dom.nameFields = {};
		MAPS.forEach(function (map, i)
		{
			keys[map.id] = DEFAULT_KEYS[i];
			names[map.id] = "";
			var row = el("div", "ft-keyrow");
			var field = makeKeyField(map.name, "Bind key for " + map.name,
				function () { return keys[map.id]; }, function (key) { keys[map.id] = key; });
			var name = makeNameField(map.name, function () { return names[map.id]; },
				function (text) { names[map.id] = text; });
			dom.keyFields[map.id] = field.input;
			dom.nameFields[map.id] = name.input;
			row.appendChild(field.label);
			row.appendChild(name.wrap);
			dom.permapKeys.appendChild(row);
		});
		var allRow = el("div", "ft-keyrow");
		var all = makeKeyField(ALL_MAPS_NAME, "Bind key for all maps",
			function () { return allKey; }, function (key) { allKey = key; });
		dom.allKeyField = all.input;
		var allNameField = makeNameField(ALL_MAPS_NAME, function () { return allName; },
			function (text) { allName = text; });
		dom.nameFields.all = allNameField.input;
		allRow.appendChild(all.label);
		allRow.appendChild(allNameField.wrap);
		dom.allmapsKey.appendChild(allRow);
		dom.allmapsToggle.addEventListener("click", function ()
		{
			var fresh = allMaps && !perMapOwn;
			setAllMaps(!allMaps);
			setHint(allMaps ? "All maps: changes now go to every map, in one bind." : fresh ?
				"One bind per map, each starting from these values." :
				"One bind per map again, each with the values it had.");
		});
		// All maps is on when the tab opens
		setAllMaps(true);
	}

	/* ---------- view ---------- */

	function selectMap(id)
	{
		if (mapById(id) !== null)
		{
			dropComposites();
		}
		if (mapById(id) === null)
		{
			return;
		}
		storePerMap();
		view.map = id;
		if (!allMaps && perMap !== null && perMap[id])
		{
			loadPerMap(id);
			refreshFields();
			renderOutput();
			renderWarnings();
			markPreset();
		}
		dom.mapButtons.forEach(function (b)
		{
			b.setAttribute("aria-pressed", b.getAttribute("data-map") === id ? "true" : "false");
		});
		resetCam();
		showSpotName();
		updateSunText();
		if (started)
		{
			loadImages();
			loadCube();
		}
		schedule();
	}

	function showSpotName()
	{
		dom.presetsMap.textContent = "for all " + MAPS.length + " maps, pictures from " + mapById(view.map).name +
			", " + spotById(view.spot).where;
		dom.canvas.setAttribute("aria-label", mapById(view.map).name + ", " + spotById(view.spot).where +
			", with your film settings");
	}

	function selectSpot(id)
	{
		if (spotById(id) === null)
		{
			return;
		}
		view.spot = id;
		dom.spotButtons.forEach(function (b)
		{
			b.setAttribute("aria-pressed", b.getAttribute("data-spot") === id ? "true" : "false");
		});
		resetCam();
		showSpotName();
		if (started)
		{
			loadImages();
			loadCube();
		}
		schedule();
	}

	// The spot's start view, as its flat image shows it.
	function resetCam()
	{
		var v = startView(view.map, view.spot);
		view.cam = { yaw: v[0], pitch: v[1], fov: FOV };
		schedule();
	}

	function turn(dYaw, dPitch)
	{
		view.cam.yaw = ((view.cam.yaw + dYaw) % 360 + 360) % 360;
		view.cam.pitch = Math.max(-85, Math.min(85, view.cam.pitch + dPitch));
		schedule();
	}

	function zoom(fov)
	{
		view.cam.fov = Math.max(FOV_MIN, Math.min(FOV_MAX, fov));
		schedule();
	}

	function setMode(mode)
	{
		view.mode = mode;
		dom.modeButtons.forEach(function (b)
		{
			b.setAttribute("aria-pressed", b.getAttribute("data-mode") === mode ? "true" : "false");
		});
		dom.panel.classList.toggle("ft-is-grid", mode === "grid");
		dom.stage.hidden = mode === "grid";
		dom.grid.hidden = mode !== "grid";
		dom.splitBar.hidden = mode !== "split";
		dom.labels.hidden = mode !== "split";
		dom.stage.classList.toggle("is-split", mode === "split");
		placeSplit();
		if (started)
		{
			loadImages();
			loadCube();
		}
		schedule();
	}

	function placeSplit()
	{
		var p = (view.split * 100).toFixed(2) + "%";
		dom.splitBar.style.left = p;
		dom.splitBar.setAttribute("aria-valuenow", String(Math.round(view.split * 100)));
	}

	function setSplit(x)
	{
		view.split = Math.min(0.98, Math.max(0.02, x));
		placeSplit();
		schedule();
	}

	// The picture: in a 360 degree view a drag turns the view (two fingers
	// zoom), in before / after a drag at the divider moves it; on a flat
	// start view a drag in before / after moves the divider anywhere.
	function wireStage()
	{
		var mode = null;            // "split" or "look" while a pointer is down
		var points = {};            // pointer id -> [x, y]
		var pinch = 0;
		var stage = dom.stage;
		var splitAt = function (event)
		{
			var rect = dom.canvas.getBoundingClientRect();
			setSplit((event.clientX - rect.left) / rect.width);
		};
		var nearSplit = function (event)
		{
			var rect = dom.canvas.getBoundingClientRect();
			var reach = event.pointerType === "mouse" ? 14 : 26;
			return Math.abs(event.clientX - (rect.left + view.split * rect.width)) <= reach;
		};
		// the 360 degree view loads when the picture is reached (askForCube)
		["pointerenter", "focus", "touchstart"].forEach(function (type)
		{
			stage.addEventListener(type, askForCube, { passive: true });
		});
		stage.addEventListener("pointerdown", function (event)
		{
			askForCube();
			if (event.pointerType === "mouse" && event.button !== 0)
			{
				return;
			}
			var cube = cubeShown();
			if (view.mode === "split" && (!cube || nearSplit(event)) && mode === null)
			{
				mode = "split";
				stage.setPointerCapture(event.pointerId);
				splitAt(event);
				return;
			}
			if (!cube || mode === "split")
			{
				return;
			}
			mode = "look";
			points[event.pointerId] = [event.clientX, event.clientY];
			stage.setPointerCapture(event.pointerId);
			stage.classList.add("is-looking");
		});
		stage.addEventListener("pointermove", function (event)
		{
			if (mode === "split")
			{
				splitAt(event);
				return;
			}
			var last = points[event.pointerId];
			if (mode !== "look" || !last)
			{
				return;
			}
			points[event.pointerId] = [event.clientX, event.clientY];
			var ids = Object.keys(points);
			if (ids.length >= 2)
			{
				var p = points[ids[0]];
				var q = points[ids[1]];
				var d = Math.max(1, Math.hypot(p[0] - q[0], p[1] - q[1]));
				if (pinch > 0)
				{
					zoom(view.cam.fov * pinch / d);
				}
				pinch = d;
				return;
			}
			// the picture follows the pointer: a pixel is the fov over the width
			var k = view.cam.fov / Math.max(1, dom.canvas.getBoundingClientRect().width);
			turn((event.clientX - last[0]) * k, (event.clientY - last[1]) * k);
		});
		["pointerup", "pointercancel", "lostpointercapture"].forEach(function (type)
		{
			stage.addEventListener(type, function (event)
			{
				delete points[event.pointerId];
				pinch = 0;
				if (Object.keys(points).length === 0)
				{
					mode = null;
					stage.classList.remove("is-looking");
				}
			});
		});
		// Ctrl + wheel (and a touchpad's pinch, which sends it) zooms; the
		// plain wheel keeps scrolling the page
		stage.addEventListener("wheel", function (event)
		{
			if (!cubeShown() || !(event.ctrlKey || event.metaKey))
			{
				return;
			}
			event.preventDefault();
			zoom(view.cam.fov * Math.exp(event.deltaY * 0.002));
		}, { passive: false });
		stage.addEventListener("keydown", function (event)
		{
			if (event.target !== stage || !cubeShown())
			{
				return;
			}
			var step = event.shiftKey ? 15 : 5;
			var keyTurns = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
			if (keyTurns[event.key])
			{
				turn(keyTurns[event.key][0], keyTurns[event.key][1]);
			}
			else if (event.key === "+" || event.key === "=")
			{
				zoom(view.cam.fov / 1.15);
			}
			else if (event.key === "-" || event.key === "_")
			{
				zoom(view.cam.fov * 1.15);
			}
			else if (event.key === "Home" || event.key === "0")
			{
				resetCam();
			}
			else
			{
				return;
			}
			event.preventDefault();
		});
		dom.splitBar.addEventListener("keydown", function (event)
		{
			var step = event.shiftKey ? 0.1 : 0.02;
			if (event.key === "ArrowLeft" || event.key === "ArrowDown")
			{
				setSplit(view.split - step);
			}
			else if (event.key === "ArrowRight" || event.key === "ArrowUp")
			{
				setSplit(view.split + step);
			}
			else if (event.key === "Home")
			{
				setSplit(0);
			}
			else if (event.key === "End")
			{
				setSplit(1);
			}
			else
			{
				return;
			}
			event.preventDefault();
		});
		// (every view is drawn at its size on the screen; a picture that grew
		// past its flat start view gets its 360 degree view)
		window.addEventListener("resize", function ()
		{
			if (started && !dom.panel.hidden)
			{
				loadCube();
			}
			schedule();
		});
	}

	// The spots under the maps: a button with its start view each, arrow
	// keys from one to the next; then reset view and the controls' help.
	function buildSpots()
	{
		dom.spotButtons = [];
		SPOTS.forEach(function (spot, i)
		{
			var b = el("button", "ft-spot");
			b.type = "button";
			b.setAttribute("data-spot", spot.id);
			b.setAttribute("aria-pressed", spot.id === view.spot ? "true" : "false");
			var c = el("canvas", "ft-spot-thumb");
			c.width = SPOT_W;
			c.height = SPOT_H;
			c.setAttribute("aria-hidden", "true");
			b.ctx = c.getContext("2d");
			b.ctx.imageSmoothingQuality = "high";
			b.appendChild(c);
			b.appendChild(el("span", "ft-spot-name", spot.name));
			b.title = spot.where.charAt(0).toUpperCase() + spot.where.slice(1) + ": a 360° view";
			b.addEventListener("click", function () { selectSpot(spot.id); });
			b.addEventListener("keydown", function (event)
			{
				var step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
				if (step === 0)
				{
					return;
				}
				event.preventDefault();
				var next = dom.spotButtons[(i + step + SPOTS.length) % SPOTS.length];
				next.focus();
				next.click();
			});
			dom.spots.appendChild(b);
			dom.spotButtons.push(b);
		});
		var tools = el("div", "ft-spot-tools");
		var reset = el("button", "btn btn-sm", "Reset view");
		reset.type = "button";
		reset.addEventListener("click", function ()
		{
			askForCube();
			resetCam();
		});
		tools.appendChild(reset);
		dom.spotHint = el("span", "ft-spot-hint");
		tools.appendChild(dom.spotHint);
		dom.spots.appendChild(tools);
	}

	function makeViewSwitch(button, key)
	{
		var sync = function ()
		{
			button.setAttribute("aria-checked", view[key] ? "true" : "false");
		};
		button.addEventListener("click", function ()
		{
			view[key] = !view[key];
			sync();
			refreshFields();
			renderWarnings();
			if (key === "promod")
			{
				setSun(sunChoice);
			}
			schedule();
		});
		sync();
	}

	function buildView()
	{
		dom.mapButtons = [];
		MAPS.forEach(function (map)
		{
			var b = el("button", "ft-map", map.name);
			b.type = "button";
			b.setAttribute("data-map", map.id);
			b.title = map.id;
			b.addEventListener("click", function () { selectMap(map.id); });
			dom.maps.appendChild(b);
			dom.mapButtons.push(b);
		});

		dom.modeButtons = Array.prototype.slice.call(dom.panel.querySelectorAll("[data-mode]"));
		dom.modeButtons.forEach(function (b)
		{
			b.addEventListener("click", function () { setMode(b.getAttribute("data-mode")); });
		});

		dom.tiles = {};
		MAPS.forEach(function (map)
		{
			var tile = el("button", "ft-tile");
			tile.type = "button";
			tile.title = "Open " + map.name;
			var canvas = el("canvas", "ft-tile-canvas");
			canvas.width = IMAGE_W / 2;
			canvas.height = IMAGE_H / 2;
			var ctx = canvas.getContext("2d");
			ctx.imageSmoothingQuality = "high";
			tile.appendChild(canvas);
			tile.appendChild(el("span", "ft-tile-name", map.name));
			tile.addEventListener("click", function ()
			{
				selectMap(map.id);
				setMode("single");
			});
			dom.grid.appendChild(tile);
			dom.tiles[map.id] = { canvas: canvas, ctx: ctx };
		});

		// Under the maps, across the grid: the numbers of all five, a column
		// each, with your settings and with the map's own film.
		var summary = el("div", "ft-summary");
		var table = el("table", "ft-summary-table");
		var caption = el("caption", "ft-summary-title", "Darkest quarter of the picture (0 black, 1 white) and " +
			"how much is cut at white");
		table.appendChild(caption);
		var head = el("tr");
		head.appendChild(el("th", "", ""));
		MAPS.forEach(function (map) { head.appendChild(el("th", "", map.name)); });
		var thead = el("thead");
		thead.appendChild(head);
		table.appendChild(thead);
		var tbody = el("tbody");
		var rows = [["Shadows", ""], ["own film", "ft-summary-own"], ["Cut at white", ""]].map(function (r)
		{
			var tr = el("tr", r[1]);
			tr.appendChild(el("th", "", r[0]));
			tbody.appendChild(tr);
			return tr;
		});
		dom.summaryRows = {};
		MAPS.forEach(function (map)
		{
			dom.summaryRows[map.id] = rows.map(function (tr)
			{
				var td = el("td");
				tr.appendChild(td);
				return td;
			});
		});
		table.appendChild(tbody);
		summary.appendChild(table);
		dom.grid.appendChild(summary);

		dom.canvas.width = IMAGE_W;
		dom.canvas.height = IMAGE_H;
		dom.ctx = dom.canvas.getContext("2d");
		dom.ctx.imageSmoothingQuality = "high";

		makeViewSwitch(document.getElementById("ft-promod"), "promod");
		makeViewSwitch(document.getElementById("ft-showgamma"), "gamma");
		makeViewSwitch(document.getElementById("ft-clip"), "clip");
		buildSpots();
		wireStage();
	}

	/* ---------- wiring ---------- */

	// Defaults, limits and the cheat flag from the dvars tab's data (its few
	// entries this tab reads: js/cod4/dvars-subset.js).
	function readDvarData()
	{
		var data = {};
		(window.COD4_DVAR_SUBSET || window.COD4_DVARS || []).forEach(function (e) { data[e.n.toLowerCase()] = e; });
		ROWS.forEach(function (spec)
		{
			var e = data[spec.dvar.toLowerCase()];
			if (!e)
			{
				return;
			}
			spec.cheat = e.c === true;
			if (typeof e.mn === "number" && typeof e.mx === "number")
			{
				spec.min = e.mn;
				spec.max = e.mx;
			}
			if (Array.isArray(spec.def) && typeof e.d === "string")
			{
				var parts = e.d.split(/\s+/).map(Number);
				if (parts.length === 3 && parts.every(isFinite))
				{
					spec.def = parts;
				}
			}
			else if (typeof e.d === "number")
			{
				spec.def = e.d;
			}
		});
	}

	function wireCopy(buttonId, source, what)
	{
		document.getElementById(buttonId).addEventListener("click", function ()
		{
			var src = source();
			var text = typeof src === "string" ? src : src.textContent;
			copyText(text).then(function ()
			{
				var n = text.split("\n").length;
				setHint(n + " " + what + (n === 1 ? "" : "s") + " copied.");
			}, function ()
			{
				setHint("Could not copy — select the text and copy it by hand.", true);
			});
		});
	}

	function init()
	{
		var panel = document.getElementById("panel-ft");
		if (panel === null)
		{
			return;
		}
		dom.panel = panel;
		["controls", "presets", "maps", "spots", "stage", "canvas", "grid", "status", "note", "output", "warn",
			"split", "labels", "import", "allmaps-toggle", "allmaps-state", "allmaps-key", "permap-keys", "permap-output",
			"permap-warn"]
			.forEach(function (name)
			{
				dom[name.replace(/-(\w)/g, function (_, c) { return c.toUpperCase(); })] =
					document.getElementById("ft-" + name);
			});
		dom.splitBar = dom.split;
		setHint = window.UI.hint(document.getElementById("ft-hint"));

		readDvarData();
		values = startValues();
		// every map starts with the game's defaults of its own
		perMap = {};
		MAPS.forEach(function (map) { perMap[map.id] = copyKeys(values, PER_MAP_KEYS); });
		ROWS.forEach(function (spec) { dom.controls.appendChild(makeRow(spec)); });
		dom.controls.appendChild(makeSunRow());
		dom.sunConsole = document.getElementById("ft-sun-console");
		buildPresets();
		dom.presetsBox = dom.presets.parentNode;
		dom.presetsMap = el("span", "ft-presets-map");
		dom.presetsBox.querySelector("summary").appendChild(dom.presetsMap);
		dom.presetsBox.addEventListener("toggle", schedule);
		buildView();
		dom.toggles = document.getElementById("ft-toggles");
		dom.togglesOutput = document.getElementById("ft-toggles-output");
		buildToggles();
		buildPerMap();

		document.getElementById("ft-reset").addEventListener("click", function ()
		{
			showOffHints({});
			setSun(DEFAULT_SUN);
			setValues(startValues());
			setHint("Reset to the game's defaults, with filmtweaks on (r_filmUseTweaks 1, r_filmTweakEnable 1) " +
				"and Promod's sunlight for a new player (1.2).");
		});
		document.getElementById("ft-random").addEventListener("click", randomize);
		document.getElementById("ft-finetune").addEventListener("click", fineTune);
		document.getElementById("ft-link").addEventListener("click", copyLink);
		document.getElementById("ft-import-go").addEventListener("click", function ()
		{
			importText(dom.import.value);
		});
		wireCopy("ft-copy", function () { return dom.output; }, "config line");
		wireCopy("ft-copy-permap", function () { return dom.permapOutput; }, "bind line");
		wireCopy("ft-copy-toggles", function () { return dom.togglesOutput; }, "bind line");
		wireCopy("ft-copy-allbinds", function ()
		{
			return allBinds().map(function (b) { return b.line; }).join(String.fromCharCode(10));
		}, "bind line");

		selectMap(DEFAULT_MAP);
		setMode("single");
		refreshFields();
		update();
		readLink();

		window.addEventListener("hashchange", function () { readLink(); });

		// (on the document: switching to another game is a tab change too)
		document.addEventListener("tabchange", function ()
		{
			if (!panel.hidden)
			{
				start();
				loadImages();
				loadCube();
				schedule();
			}
			else
			{
				releaseCubes();
				releaseImages();
			}
		});
		if (!panel.hidden)
		{
			start();
		}
	}

	if (document.readyState === "loading")
	{
		document.addEventListener("DOMContentLoaded", init);
	}
	else
	{
		init();
	}
})();
