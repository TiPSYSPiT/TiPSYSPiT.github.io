/*
 * CoD4 filmtweaks: the 360 degree spots of the live preview.
 *
 * Each spot is a cube of six 90 degree views, rendered by the CoD4 demo
 * viewer's 3D map (lightmaps, light grid, sun shadows, fog, sky) from one
 * place on the map, with no film pass. A frame is drawn in two passes, the
 * way the game draws its own: the view into an 8 bit picture first, then
 * the film pass over that picture - the preview's own shaders and
 * constants (filmtweaks.js hands them in), so the colors are the same as
 * in the flat preview.
 *
 * Plain script, no modules: also works from disk (file://).
 */
(function ()
{
	"use strict";

	// A face goes onto the graphics card in this many strips, one per task.
	var STRIPS = 4;

	// The next task at once (a timer would wait at least 4 ms after a few
	// rounds), still letting the page draw in between.
	var nextTask = (function ()
	{
		if (typeof window.MessageChannel !== "function")
		{
			return function (callback) { window.setTimeout(callback, 0); };
		}
		var channel = new window.MessageChannel();
		var queue = [];
		channel.port1.onmessage = function ()
		{
			var callback = queue.shift();
			if (callback)
			{
				callback();
			}
		};
		return function (callback)
		{
			queue.push(callback);
			channel.port2.postMessage(0);
		};
	})();

	// A ray per pixel into the cube map, drawn upside down into the frame
	// buffer, so its first row is the picture's top row, as in an image the
	// film pass reads. The cube's faces are stored in WebGL cube map space,
	// which is the world (z up) as (x, z, -y).
	var PANO_VERTEX =
		"attribute vec2 a_pos;\n" +
		"varying vec2 v_ndc;\n" +
		"void main()\n" +
		"{\n" +
		"\tv_ndc = a_pos;\n" +
		"\tgl_Position = vec4(a_pos.x, -a_pos.y, 0.0, 1.0);\n" +
		"}\n";

	// With another sunlight: the same view without sun (u_off) plus u_sun times
	// the sun's share - the game scales its sun's color the same way, so
	// the picture is linear in it.
	var PANO_FRAGMENT =
		"uniform samplerCube u_cube;\n" +
		"uniform samplerCube u_off;\n" +
		"uniform float u_sun;\n" +
		"uniform vec3 u_f;\n" +
		"uniform vec3 u_r;\n" +
		"uniform vec3 u_u;\n" +
		"uniform vec2 u_tan;\n" +
		"varying vec2 v_ndc;\n" +
		"void main()\n" +
		"{\n" +
		"\tvec3 d = u_f + v_ndc.x * u_tan.x * u_r + v_ndc.y * u_tan.y * u_u;\n" +
		"\tvec3 c = vec3(d.x, d.z, -d.y);\n" +
		"\tvec3 lit = textureCube(u_cube, c).rgb;\n" +
		"\tvec3 dark = textureCube(u_off, c).rgb;\n" +
		"\tgl_FragColor = vec4(u_sun == 1.0 ? lit : dark + u_sun * (lit - dark), 1.0);\n" +
		"}\n";

	// Decoding a face and reading its pixels back takes 50 to 200 ms: where the
	// browser can, a worker does it, so the page keeps answering meanwhile. Its
	// 2D canvas is kept in memory like the page's own, and the pixels are the
	// same. The worker is made from this text (a blob), which also works from
	// disk; without workers, OffscreenCanvas or createImageBitmap - or when the
	// page's policy refuses the blob - the page decodes the face itself.
	var DECODER =
		"self.onmessage = function (event)\n" +
		"{\n" +
		"\tvar m = event.data;\n" +
		"\tvar fail = function () { self.postMessage({ job: m.job, ok: false }); };\n" +
		"\ttry\n" +
		"\t{\n" +
		"\t\tvar comma = m.url.indexOf(',');\n" +
		"\t\tvar type = m.url.slice(5, m.url.indexOf(';'));\n" +
		"\t\tvar text = atob(m.url.slice(comma + 1));\n" +
		"\t\tvar bytes = new Uint8Array(text.length);\n" +
		"\t\tfor (var i = 0; i < text.length; i++)\n" +
		"\t\t{\n" +
		"\t\t\tbytes[i] = text.charCodeAt(i);\n" +
		"\t\t}\n" +
		"\t\tcreateImageBitmap(new Blob([bytes], { type: type }),\n" +
		"\t\t\t{ colorSpaceConversion: 'none', premultiplyAlpha: 'none' }).then(function (bitmap)\n" +
		"\t\t{\n" +
		"\t\t\tvar canvas = new OffscreenCanvas(m.size, m.size);\n" +
		"\t\t\tvar ctx = canvas.getContext('2d', { willReadFrequently: true });\n" +
		"\t\t\tctx.imageSmoothingQuality = 'high';\n" +
		"\t\t\tctx.drawImage(bitmap, 0, 0, m.size, m.size);\n" +
		"\t\t\tbitmap.close();\n" +
		"\t\t\tvar data = ctx.getImageData(0, 0, m.size, m.size).data;\n" +
		"\t\t\tself.postMessage({ job: m.job, ok: true, buffer: data.buffer }, [data.buffer]);\n" +
		"\t\t}).catch(fail);\n" +
		"\t}\n" +
		"\tcatch (err)\n" +
		"\t{\n" +
		"\t\tfail();\n" +
		"\t}\n" +
		"};\n";

	var decoder = null;         // the worker, once it is made
	var decoderOff = false;     // no worker here: the page decodes
	var jobs = {};              // job number -> callback
	var jobCount = 0;

	function startDecoder()
	{
		if (decoder !== null || decoderOff)
		{
			return;
		}
		try
		{
			if (typeof window.Worker !== "function" || typeof window.OffscreenCanvas !== "function" ||
				typeof window.createImageBitmap !== "function" || typeof window.Blob !== "function" || !window.URL)
			{
				decoderOff = true;
				return;
			}
			var url = window.URL.createObjectURL(new window.Blob([DECODER], { type: "text/javascript" }));
			decoder = new window.Worker(url);
			decoder.onmessage = function (event)
			{
				var then = jobs[event.data.job];
				delete jobs[event.data.job];
				if (then)
				{
					then(event.data.ok ? new Uint8Array(event.data.buffer) : null);
				}
			};
			// a worker that cannot start (refused by the page's policy, say):
			// every face waiting for it is decoded by the page instead
			decoder.onerror = function (event)
			{
				if (event && event.preventDefault)
				{
					event.preventDefault();
				}
				decoderOff = true;
				decoder = null;
				var waiting = jobs;
				jobs = {};
				Object.keys(waiting).forEach(function (job) { waiting[job](null); });
			};
		}
		catch (err)
		{
			decoderOff = true;
			decoder = null;
		}
	}

	// The pixels of a face (a data URL) at size x size: then(Uint8Array), null
	// when the picture could not be read.
	function decodeFace(url, size, readOnPage, then)
	{
		startDecoder();
		var onPage = function ()
		{
			var img = new window.Image();
			img.onload = function ()
			{
				var data = null;
				try
				{
					data = readOnPage(img);
				}
				catch (err)
				{
					data = null;
				}
				then(data);
			};
			img.onerror = function () { then(null); };
			img.src = url;
		};
		if (decoder === null)
		{
			onPage();
			return;
		}
		var job = ++jobCount;
		// (a face the worker could not decode gets a second try on the page)
		jobs[job] = function (data)
		{
			if (data === null)
			{
				onPage();
			}
			else
			{
				then(data);
			}
		};
		try
		{
			decoder.postMessage({ job: job, url: url, size: size });
		}
		catch (err)
		{
			delete jobs[job];
			onPage();
		}
	}

	// The longest side drawn, so a large screen does not cost more than it shows.
	var MAX_W = 2560;

	function create(filmVertex, filmFragment)
	{
		var canvas = document.createElement("canvas");
		var opts = { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false,
			preserveDrawingBuffer: true };
		var gl = null;
		var gl2 = false;
		try
		{
			gl = canvas.getContext("webgl2", opts);
			gl2 = gl !== null;
			if (gl === null)
			{
				gl = canvas.getContext("webgl", opts) || canvas.getContext("experimental-webgl", opts);
			}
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

		function program(vertexText, fragmentText, names)
		{
			var compile = function (type, source)
			{
				var shader = gl.createShader(type);
				gl.shaderSource(shader, source);
				gl.compileShader(shader);
				return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
			};
			var vs = compile(gl.VERTEX_SHADER, vertexText);
			var fs = compile(gl.FRAGMENT_SHADER, "precision " + precision + " float;\n" + fragmentText);
			if (vs === null || fs === null)
			{
				return null;
			}
			var p = gl.createProgram();
			gl.attachShader(p, vs);
			gl.attachShader(p, fs);
			gl.bindAttribLocation(p, 0, "a_pos");
			gl.linkProgram(p);
			if (!gl.getProgramParameter(p, gl.LINK_STATUS))
			{
				return null;
			}
			var u = { program: p };
			names.forEach(function (name) { u[name] = gl.getUniformLocation(p, name); });
			return u;
		}

		var pano = program(PANO_VERTEX, PANO_FRAGMENT, ["u_cube", "u_off", "u_sun", "u_f", "u_r", "u_u", "u_tan"]);
		var film = program(filmVertex, filmFragment, ["u_image", "u_bias", "u_base", "u_delta", "u_gamma", "u_clip"]);
		if (pano === null || film === null)
		{
			return null;
		}

		var buffer = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

		// The 8 bit picture between the two passes.
		var picture = gl.createTexture();
		var frameBuffer = gl.createFramebuffer();
		var picW = 0;
		var picH = 0;

		function sizePicture(w, h)
		{
			if (w === picW && h === picH)
			{
				return;
			}
			picW = w;
			picH = h;
			gl.bindTexture(gl.TEXTURE_2D, picture);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			gl.bindFramebuffer(gl.FRAMEBUFFER, frameBuffer);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, picture, 0);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		}

		var cubes = {};
		var pending = {};          // key -> texture still being filled
		var maxCube = gl.getParameter(gl.MAX_CUBE_MAP_TEXTURE_SIZE) || 0;

		return {
			canvas: canvas,
			maxFace: maxCube,
			has: function (key) { return cubes.hasOwnProperty(key); },
			keys: function () { return Object.keys(cubes); },
			drop: function (key)
			{
				if (cubes[key])
				{
					gl.deleteTexture(cubes[key]);
					delete cubes[key];
				}
				if (pending[key])
				{
					gl.deleteTexture(pending[key]);
					delete pending[key];
				}
			},

			// The six faces (data URLs) at size x size: from the pixels a 2D
			// canvas decodes (as the flat preview does), smaller when asked.
			// One face at a time - decoded by the worker where there is one,
			// then onto the card a strip per task - so the page keeps drawing
			// while a view arrives; done(ok) when all six are there. A view
			// dropped meanwhile is left unfinished: done(false, true).
			upload: function (key, urls, size, done)
			{
				// (an error left from before is not this upload's)
				for (var e = 0; e < 8 && gl.getError() !== gl.NO_ERROR; e++)
				{
					continue;
				}
				var tex = gl.createTexture();
				pending[key] = tex;
				var face = 0;
				var row = 0;                // the next strip of the face being sent
				var strip = Math.max(1, Math.ceil(size / STRIPS));
				var data = null;            // the face's pixels, read once
				var ok = true;

				// Read back on the page, where no worker does it: a canvas kept
				// in memory, not on the graphics card (no readback stalls, and
				// the faces come out the same in every Chrome state; Firefox
				// gives the same pixels either way).
				var tmp = null;
				var ctx = null;
				var readFace = function (img)
				{
					if (tmp === null)
					{
						tmp = document.createElement("canvas");
						tmp.width = size;
						tmp.height = size;
						ctx = tmp.getContext("2d", { willReadFrequently: true });
						ctx.imageSmoothingQuality = "high";
					}
					ctx.drawImage(img, 0, 0, size, size);
					return new Uint8Array(ctx.getImageData(0, 0, size, size).data.buffer);
				};

				var finish = function ()
				{
					delete pending[key];
					if (ok)
					{
						cubes[key] = tex;
					}
					else
					{
						gl.deleteTexture(tex);
					}
					done(ok);
				};

				var step = function ()
				{
					if (pending[key] !== tex)
					{
						done(false, true);     // dropped while loading
						return;
					}
					if (face < 6 && data === null)
					{
						decodeFace(urls[face], size, readFace, function (pixels)
						{
							if (pending[key] !== tex)
							{
								done(false, true);
								return;
							}
							if (pixels === null || pixels.length !== size * size * 4)
							{
								ok = false;
								finish();
								return;
							}
							data = pixels;
							row = 0;
							step();
						});
						return;
					}
					try
					{
						gl.bindTexture(gl.TEXTURE_CUBE_MAP, tex);
						if (face < 6)
						{
							var target = gl.TEXTURE_CUBE_MAP_POSITIVE_X + face;
							gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
							gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
							gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
							if (row === 0)
							{
								gl.texImage2D(target, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
							}
							// onto the card a strip at a time
							var h = Math.min(strip, size - row);
							gl.texSubImage2D(target, 0, 0, row, size, h, gl.RGBA, gl.UNSIGNED_BYTE,
								data.subarray(row * size * 4, (row + h) * size * 4));
							ok = ok && gl.getError() === gl.NO_ERROR;
							row += h;
							if (row >= size)
							{
								row = 0;
								data = null;
								face++;
							}
							nextTask(step);
							return;
						}
						gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
						gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
						gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
						// mipmaps keep a wide view from shimmering; WebGL 1 has them
						// only for power-of-two sizes
						if (gl2 || (size & (size - 1)) === 0)
						{
							gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
							gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
						}
						else
						{
							gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
						}
						ok = ok && gl.getError() === gl.NO_ERROR;
					}
					catch (err)
					{
						ok = false;
					}
					finish();
				};
				step();
			},

			// The view (yaw, pitch in degrees, z up; fov across) at w x h,
			// then the film pass per part: [{ pass, x0, x1 }] in pixels. sun:
			// { key, f } - the view without sun and the sun's share - or null.
			draw: function (key, cam, w, h, parts, clip, sun)
			{
				if (w > MAX_W)
				{
					h = Math.round(h * MAX_W / w);
					w = MAX_W;
				}
				if (canvas.width !== w || canvas.height !== h)
				{
					canvas.width = w;
					canvas.height = h;
				}
				sizePicture(w, h);
				var yaw = cam.yaw * Math.PI / 180;
				var pitch = cam.pitch * Math.PI / 180;
				var f = [Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch)];
				var r = [Math.sin(yaw), -Math.cos(yaw), 0];
				var u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
				var t = Math.tan(cam.fov * Math.PI / 360);

				gl.bindFramebuffer(gl.FRAMEBUFFER, frameBuffer);
				gl.viewport(0, 0, w, h);
				gl.useProgram(pano.program);
				gl.activeTexture(gl.TEXTURE0);
				gl.bindTexture(gl.TEXTURE_CUBE_MAP, cubes[key]);
				gl.uniform1i(pano.u_cube, 0);
				gl.activeTexture(gl.TEXTURE1);
				gl.bindTexture(gl.TEXTURE_CUBE_MAP, sun && cubes[sun.key] ? cubes[sun.key] : cubes[key]);
				gl.uniform1i(pano.u_off, 1);
				gl.uniform1f(pano.u_sun, sun && cubes[sun.key] ? sun.f : 1);
				gl.activeTexture(gl.TEXTURE0);
				gl.uniform3f(pano.u_f, f[0], f[1], f[2]);
				gl.uniform3f(pano.u_r, r[0], r[1], r[2]);
				gl.uniform3f(pano.u_u, u[0], u[1], u[2]);
				gl.uniform2f(pano.u_tan, t, t * h / w);
				gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

				gl.bindFramebuffer(gl.FRAMEBUFFER, null);
				gl.viewport(0, 0, w, h);
				gl.useProgram(film.program);
				gl.bindTexture(gl.TEXTURE_2D, picture);
				gl.uniform1i(film.u_image, 0);
				gl.uniform1f(film.u_clip, clip ? 1 : 0);
				gl.enable(gl.SCISSOR_TEST);
				parts.forEach(function (part)
				{
					var k = part.pass.k;
					var x0 = Math.round(part.x0 * w);
					var x1 = Math.round(part.x1 * w);
					if (x1 <= x0)
					{
						return;
					}
					gl.scissor(x0, 0, x1 - x0, h);
					gl.uniform4f(film.u_bias, k.bias, k.bias, k.bias, k.w);
					gl.uniform3f(film.u_base, k.base[0], k.base[1], k.base[2]);
					gl.uniform3f(film.u_delta, k.delta[0], k.delta[1], k.delta[2]);
					gl.uniform1f(film.u_gamma, part.pass.gammaExp);
					gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
				});
				gl.disable(gl.SCISSOR_TEST);
				return canvas;
			}
		};
	}

	window.FilmtweakPano = { create: create };
})();
