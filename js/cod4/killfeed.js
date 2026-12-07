/*
 * Killfeed colors: pick a color per DVAR, or paste the values you already
 * have in your config to see what color they are.
 *
 * Only the two team color DVARs are handled here, because those are the ones
 * that decide how the names in the killfeed are tinted.
 *
 * The exact numbers a row holds live in its data-rgba attribute. The color
 * swatch is only a preview: reading the color back out of it would round
 * every channel to 8 bit and quietly turn a pasted 0.5 into 0.502.
 */
(function ()
{
	"use strict";

	var copyText = window.UI.copyText;
	var formatChannel = window.UI.formatNumber;     // "0.502" rather than "0.502000", a plain "1"
	var toHex = window.UI.toHex;
	var hexToRgb = window.UI.hexToRgb;
	var cssColor = window.UI.cssColor;
	var setHint = function () {};

	// Each row shows a short label but always emits the full DVAR name, which
	// is kept in the row's data-dvar attribute.
	var DEFAULT_ROWS = [
		{ dvar: "g_TeamColor_Allies", label: "Allies", rgba: [0.498, 0.655, 1, 1] },
		{ dvar: "g_TeamColor_Axis", label: "Axis", rgba: [1, 0.541, 0.361, 1] }
	];

	// The icons as data URLs, from js/cod4/killfeed-icons.js. They come
	// uncropped, with very different amounts of transparent margin, so each
	// one is measured once and only its visible part is shown (see measureIcon).
	// Data URLs rather than image files because an image loaded from a file://
	// URL cannot be read back from a canvas, and the page must work from disk.
	var ICONS = window.KILLFEED_ICONS || {};

	// Alpha (of 255) a pixel needs to count as visible. Below that it cannot be
	// seen, but a stray one would still widen the box; real antialiased edges
	// sit well above it.
	var ALPHA_THRESHOLD = 4;

	// The weapons of the preview's kills (Promod X, weapons/mp) and the icon
	// showing the killIcon each weapon file names. The icon keys follow the
	// icon names without the hud_icon_ prefix; where they differ, the icon
	// name is noted.
	var WEAPONS = {
		deserteagle_mp: { name: "Desert Eagle", icon: "desert_eagle" },
		m4_mp: { name: "M4 Carbine", icon: "m4carbine" },
		m40a3_mp: { name: "M40A3", icon: "m40a3" },
		frag_grenade_mp: { name: "Frag grenade", icon: "grenade" }   // hud_us_grenade
	};

	// Killfeed icons that belong to a way of dying rather than to a weapon.
	var SPECIAL = {
		headshot: { name: "headshot", icon: "headshot" },
		knife: { name: "melee", icon: "knife" },
		car: { name: "car explosion", icon: "car" },
		falling: { name: "fall", icon: "falling" },
		suicide: { name: "suicide", icon: "suicide" }
	};

	// Sample kills for the preview, one for each line of the highest line
	// count. Each kill is scored by one team against the other, so both colors
	// show up in both positions. A headshot shows the headshot icon in place
	// of the weapon's, not next to it; a fall or a suicide has no attacker, as
	// in the game.
	var PREVIEW_ROWS = [
		{ attacker: "alpha", victim: "bravo", team: 0, kind: "headshot" },
		{ attacker: "charlie", victim: "delta", team: 1, weapon: "m4_mp" },
		{ attacker: "echo", victim: "foxtrot", team: 0, weapon: "m40a3_mp" },
		{ attacker: "golf", victim: "hotel", team: 1, weapon: "deserteagle_mp" },
		{ attacker: "india", victim: "juliet", team: 0, kind: "knife" },
		{ attacker: "kilo", victim: "lima", team: 1, weapon: "frag_grenade_mp" },
		{ attacker: "mike", victim: "november", team: 0, kind: "car" },
		{ victim: "oscar", team: 1, kind: "falling" },
		{ victim: "papa", team: 0, kind: "suicide" }
	];

	// con_gameMsgWindow0 is the killfeed window. MsgTime is a float with no
	// upper bound in the engine, capped here at 999. The defaults are the
	// engine's own: 5 seconds, 4 lines.
	// LineCount is an int from 1 to 9, as stock CoD4 registers it
	// (cl_console.cpp): the game ignores anything outside that, Dvar_SetVariant
	// prints "is not a valid value" and keeps the old value.
	var OPTIONS = {
		msgTime: { dvar: "con_gameMsgWindow0MsgTime", def: 5, min: 0, max: 999, integer: false,
			label: "Display time", unit: "seconds" },
		lineCount: { dvar: "con_gameMsgWindow0LineCount", def: 4, min: 1, max: 9, integer: true,
			label: "Line count", unit: "lines" }
	};

	// A key name that would break the bind line apart.
	var BIND_KEY_BAD = window.UI.BIND_KEY_BAD;


	var rowsBox = null;
	var keyField = null;
	var actionField = null;
	var bindBox = null;
	var cmdsBox = null;
	var feedBox = null;
	var hint = null;

	// Visible box of each icon by key, filled once by measureIcons. Until it
	// is, the preview stays hidden rather than showing icons that jump.
	var iconBoxes = {};
	var iconsReady = false;

	// Last valid value of each option; a field holding something invalid never
	// reaches the output or the preview.
	var optionValues = { msgTime: OPTIONS.msgTime.def, lineCount: OPTIONS.lineCount.def };
	var optionFields = { msgTime: null, lineCount: null };

	/* ---------- value conversion ---------- */

	function formatRgba(rgba)
	{
		return formatChannel(rgba[0]) + " " + formatChannel(rgba[1]) + " " +
			formatChannel(rgba[2]) + " " + formatChannel(rgba[3]);
	}

	// The game takes 0 to 1 for every channel.
	function inRange(rgba)
	{
		return rgba.every(function (value) { return value >= 0 && value <= 1; });
	}

	// Accepts "0.62 0.506 0.714 1", comma separated values, a quoted group, a
	// whole config line (quoted or not) and a bind line pasted straight in:
	// of a line that names dvars, the values after this one (dvar) are taken.
	// Alpha may be left off. The reading itself is window.UI.parseRgba, which
	// the scoreboard tab uses too.
	function parseRgba(raw, dvar)
	{
		var values = window.UI.parseRgba(raw, dvar);
		return values !== null && inRange(values) ? values : null;
	}

	// The values a pasted line gives another row by naming its dvar, or null.
	function namedRgba(found, dvar)
	{
		var wanted = dvar.toLowerCase();
		for (var i = 0; i < found.length; i++)
		{
			if (found[i].name === wanted && inRange(found[i].rgba))
			{
				return found[i].rgba;
			}
		}
		return null;
	}

	function readRgba(row)
	{
		return parseRgba(row.getAttribute("data-rgba")) || [0, 0, 0, 1];
	}

	// "skip" names the field the user is typing in, so it is not rewritten
	// under the cursor. Pass null when the change came from somewhere else.
	function writeRgba(row, rgba, skip)
	{
		row.setAttribute("data-rgba", formatRgba(rgba));
		row.querySelector(".kf-color").value = toHex(rgba);

		var value = row.querySelector(".kf-value");
		value.classList.remove("is-invalid");
		if (skip !== "value")
		{
			value.value = formatRgba(rgba);
		}

		var hex = row.querySelector(".kf-hex");
		hex.classList.remove("is-invalid");
		if (skip !== "hex")
		{
			hex.value = toHex(rgba);
		}
	}

	/* ---------- rows ---------- */

	function makeRow(data)
	{
		var row = document.createElement("div");
		row.className = "kf-row";

		var color = document.createElement("input");
		color.type = "color";
		color.className = "kf-color";
		color.setAttribute("aria-label", "Color");

		var name = document.createElement("input");
		name.type = "text";
		name.className = "kf-dvar";
		name.value = data.label;
		name.readOnly = true;
		name.title = data.dvar;
		name.spellcheck = false;
		name.autocomplete = "off";
		name.setAttribute("aria-label", "DVAR name");
		row.setAttribute("data-dvar", data.dvar);

		var value = document.createElement("input");
		value.type = "text";
		value.className = "kf-value";
		value.placeholder = "0 0 0 1";
		value.spellcheck = false;
		value.autocomplete = "off";
		value.title = "Red, green, blue and alpha from 0 to 1";
		value.setAttribute("aria-label", "Value: red green blue alpha");
		window.Decimal.attachList(value);

		var hex = document.createElement("input");
		hex.type = "text";
		hex.className = "kf-hex";
		hex.placeholder = "#ffffff";
		hex.spellcheck = false;
		hex.autocomplete = "off";
		hex.title = "Hex color, e.g. #9e81b6";
		hex.setAttribute("aria-label", "Hex color");

		row.appendChild(color);
		row.appendChild(name);
		row.appendChild(value);
		row.appendChild(hex);

		writeRgba(row, data.rgba, null);
		return row;
	}

	function renderRows(list)
	{
		rowsBox.innerHTML = "";
		for (var i = 0; i < list.length; i++)
		{
			rowsBox.appendChild(makeRow(list[i]));
		}
	}

	// Every named row as { dvar, value } with the value already formatted.
	function collectEntries()
	{
		var rows = rowsBox.querySelectorAll(".kf-row");
		var entries = [];

		for (var i = 0; i < rows.length; i++)
		{
			// The field only shows a short label, so the real name comes from
			// the row itself.
			var dvar = rows[i].getAttribute("data-dvar");
			if (!dvar)
			{
				continue;
			}

			entries.push({ dvar: dvar, value: formatRgba(readRgba(rows[i])) });
		}

		return entries;
	}

	// What is wrong with the key and action, or null. The line has to stay one
	// bind command: a key name is one word, so no space, quote or semicolon,
	// and the action sits inside the quotes, so it may not hold a quote (its
	// semicolons are fine: they split the action, inside the bind).
	function bindProblem()
	{
		var badKey = BIND_KEY_BAD.test(keyField.value.trim());
		var badAction = actionField.value.indexOf('"') !== -1;
		keyField.classList.toggle("is-invalid", badKey);
		actionField.classList.toggle("is-invalid", badAction);
		if (badKey)
		{
			return "A bind key is one word, without spaces, quotes or semicolons.";
		}
		return badAction ? "The action cannot contain quotes." : null;
	}

	// bind W "+forward; g_TeamColor_Allies 0.498 0.655 1 1; ..."
	// Re-applies the colors on every key press, so a server that resets them
	// does not keep them reset. Clearing the key or the action drops the line.
	function buildBindLine(entries)
	{
		if (keyField === null || actionField === null)
		{
			return null;
		}

		var key = keyField.value.trim();
		var action = actionField.value.trim();
		if (key === "" || action === "" || bindProblem() !== null)
		{
			return null;
		}

		var parts = [action];
		for (var i = 0; i < entries.length; i++)
		{
			parts.push(entries[i].dvar + " " + entries[i].value);
		}

		return "bind " + key + ' "' + parts.join("; ") + '"';
	}

	// The two killfeed window settings, as config lines of their own.
	function buildCommands()
	{
		return [
			"seta " + OPTIONS.msgTime.dvar + ' "' + formatChannel(optionValues.msgTime) + '"',
			"seta " + OPTIONS.lineCount.dvar + ' "' + optionValues.lineCount + '"'
		].join("\n");
	}

	/* ---------- killfeed options ---------- */

	// A number in range, or null. Line count must be a whole number; the display
	// time may carry decimals, since the dvar is a float.
	function parseOption(key, raw)
	{
		var spec = OPTIONS[key];
		var text = String(raw).trim();
		if (text === "")
		{
			return null;
		}

		var value = window.Decimal.parse(text);
		if (value === null || value < spec.min || value > spec.max)
		{
			return null;
		}
		if (spec.integer && Math.floor(value) !== value)
		{
			return null;
		}

		return value;
	}

	function onOptionInput(key)
	{
		var field = optionFields[key];
		var value = parseOption(key, field.value);

		if (value === null)
		{
			field.classList.add("is-invalid");
			return;
		}

		field.classList.remove("is-invalid");
		var changedLines = key === "lineCount" && value !== optionValues.lineCount;
		optionValues[key] = value;

		if (changedLines)
		{
			buildPreview();
		}
		renderOutput();
	}

	// Leaving an invalid value behind puts the last good one back and says why.
	function onOptionBlur(key)
	{
		var field = optionFields[key];
		if (!field.classList.contains("is-invalid"))
		{
			return;
		}

		var spec = OPTIONS[key];
		field.classList.remove("is-invalid");
		field.value = spec.integer ? String(optionValues[key]) : formatChannel(optionValues[key]);
		setHint(spec.label + " takes " + (spec.integer ? "a whole number " : "a number ") +
			"from " + spec.min + " to " + spec.max + " " + spec.unit + ". Kept " + field.value + ".", true);
	}

	function resetOptions()
	{
		for (var key in OPTIONS)
		{
			if (OPTIONS.hasOwnProperty(key))
			{
				optionValues[key] = OPTIONS[key].def;
				if (optionFields[key] !== null)
				{
					optionFields[key].value = String(OPTIONS[key].def);
					optionFields[key].classList.remove("is-invalid");
					window.Decimal.sync(optionFields[key]);
				}
			}
		}
	}

	// textContent, never innerHTML: the bind key and action are free text.
	function fill(box, text, placeholder)
	{
		if (box === null)
		{
			return;
		}

		var empty = text === "";
		box.textContent = empty ? placeholder : text;
		box.classList.toggle("is-empty", empty);
	}

	function renderOutput()
	{
		var bind = buildBindLine(collectEntries());
		var problem = keyField === null || actionField === null ? null : bindProblem();
		fill(bindBox, bind === null ? "" : bind,
			problem || "Enter a bind key and action to generate this line.");
		// the console takes 255 characters; a longer bind works from a config only
		window.UI.bindNote(document.getElementById("kf-bind-note"), bind === null ? "" : bind);
		fill(cmdsBox, buildCommands(), "");
		renderPreview();
	}

	/* ---------- killfeed preview ---------- */

	// The smallest rectangle holding every pixel with alpha above the
	// threshold, in the image's own pixels. An image that cannot be read back
	// keeps its full size, so it still shows, just with its margin.
	function measureIcon(key, canvas)
	{
		var img = new Image();
		img.src = ICONS[key];

		return img.decode().then(function ()
		{
			var width = img.naturalWidth;
			var height = img.naturalHeight;
			var box = { x: 0, y: 0, w: width, h: height, width: width, height: height, img: img };

			var data;
			try
			{
				canvas.width = width;
				canvas.height = height;
				var ctx = canvas.getContext("2d", { willReadFrequently: true });
				ctx.drawImage(img, 0, 0);
				data = ctx.getImageData(0, 0, width, height).data;
			}
			catch (err)
			{
				return box;
			}

			var left = width, top = height, right = -1, bottom = -1;
			for (var y = 0; y < height; y++)
			{
				for (var x = 0; x < width; x++)
				{
					if (data[(y * width + x) * 4 + 3] > ALPHA_THRESHOLD)
					{
						if (x < left) { left = x; }
						if (x > right) { right = x; }
						if (y < top) { top = y; }
						bottom = y;
					}
				}
			}

			if (right !== -1)
			{
				box.x = left;
				box.y = top;
				box.w = right - left + 1;
				box.h = bottom - top + 1;
			}
			return box;
		}, function ()
		{
			return null;
		});
	}

	// What a kill shows between the names.
	function iconOf(kill)
	{
		return kill.weapon ? WEAPONS[kill.weapon] : SPECIAL[kill.kind];
	}

	// The icons the preview's kills show, each once.
	function previewIcons()
	{
		var keys = [];
		PREVIEW_ROWS.forEach(function (kill)
		{
			var key = iconOf(kill).icon;
			if (keys.indexOf(key) === -1 && ICONS[key])
			{
				keys.push(key);
			}
		});
		return keys;
	}

	// Every icon the preview shows, once. They share one canvas, which is safe
	// because each draws and reads back in a single step. The decoded image
	// stays in the cache with its box, so the preview's copies of it are ready
	// the moment they are added and never paint in late.
	function measureIcons()
	{
		var canvas = document.createElement("canvas");
		return Promise.all(previewIcons().map(function (key)
		{
			return measureIcon(key, canvas).then(function (box)
			{
				iconBoxes[key] = box;
			});
		}));
	}

	function percent(fraction)
	{
		return (fraction * 100) + "%";
	}

	// A box as tall as the CSS says, in the shape of the icon's visible part,
	// holding the whole image scaled and shifted so only that part shows. It
	// is all in percent of the box, so the one height in the CSS decides the
	// size of every icon.
	function makeIcon(entry)
	{
		var clip = document.createElement("span");
		clip.className = "kf-icon";
		clip.setAttribute("role", "img");
		clip.setAttribute("aria-label", entry.name);

		var box = iconBoxes[entry.icon];
		if (!box)
		{
			return clip;
		}

		clip.style.aspectRatio = box.w + " / " + box.h;

		var img = document.createElement("img");
		img.src = ICONS[entry.icon];
		img.alt = "";
		img.draggable = false;
		img.style.width = percent(box.width / box.w);
		img.style.height = percent(box.height / box.h);
		img.style.left = percent(-box.x / box.w);
		img.style.top = percent(-box.y / box.h);
		clip.appendChild(img);
		return clip;
	}

	function makeNick(name, role)
	{
		var span = document.createElement("span");
		span.className = "kf-nick";
		span.setAttribute("data-role", role);
		span.textContent = name;
		return span;
	}

	// Name - icon - name, as in the game. A kill with no attacker (a fall, a
	// suicide) is just the icon and the victim.
	function makeLine(kill)
	{
		var line = document.createElement("div");
		line.className = "kf-line";
		line.setAttribute("data-team", String(kill.team));

		if (kill.attacker)
		{
			line.appendChild(makeNick(kill.attacker, "attacker"));
		}

		line.appendChild(makeIcon(iconOf(kill)));

		line.appendChild(makeNick(kill.victim, kill.attacker ? "victim" : "self"));
		return line;
	}

	// As many lines as con_gameMsgWindow0LineCount allows.
	function buildPreview()
	{
		if (feedBox === null)
		{
			return;
		}

		feedBox.innerHTML = "";
		feedBox.classList.toggle("is-loading", !iconsReady);

		var count = Math.min(optionValues.lineCount, PREVIEW_ROWS.length);
		for (var i = 0; i < count; i++)
		{
			feedBox.appendChild(makeLine(PREVIEW_ROWS[i]));
		}

		renderPreview();
	}

	// The attacker takes their team's color and the victim the other one; with
	// no attacker, the victim keeps their own.
	function renderPreview()
	{
		if (feedBox === null || rowsBox === null)
		{
			return;
		}

		var rows = rowsBox.querySelectorAll(".kf-row");
		if (rows.length < 2)
		{
			return;
		}

		// The names use ^8 / ^9, for which the game takes the color but always
		// alpha 1 (kisak cl_cgame_mp.cpp:1318-1324), as the scoreboard preview does.
		var colors = [cssColor(readRgba(rows[0]), 1), cssColor(readRgba(rows[1]), 1)];
		var lines = feedBox.querySelectorAll(".kf-line");

		for (var i = 0; i < lines.length; i++)
		{
			var team = Number(lines[i].getAttribute("data-team"));
			var nicks = lines[i].querySelectorAll(".kf-nick");
			for (var n = 0; n < nicks.length; n++)
			{
				var role = nicks[n].getAttribute("data-role");
				nicks[n].style.color = colors[role === "victim" ? 1 - team : team];
			}
		}
	}

	function onRowInput(event)
	{
		var field = event.target;
		var row = field.parentNode;

		if (field.className === "kf-color")
		{
			var picked = hexToRgb(field.value);
			if (picked !== null)
			{
				writeRgba(row, [picked[0], picked[1], picked[2], readRgba(row)[3]], null);
			}
		}
		else if (field.className.indexOf("kf-value") !== -1)
		{
			// A pasted line may name the other row's dvar too (the bind line
			// does): then each row takes its own values.
			var found = window.UI.parseRgbaLines(field.value);
			var rows = rowsBox.querySelectorAll(".kf-row");
			var others = 0;
			for (var i = 0; i < rows.length; i++)
			{
				var other = rows[i] === row ? null : namedRgba(found, rows[i].getAttribute("data-dvar"));
				if (other !== null)
				{
					writeRgba(rows[i], other, null);
					others++;
				}
			}

			var parsed = parseRgba(field.value, row.getAttribute("data-dvar"));
			if (parsed !== null)
			{
				writeRgba(row, parsed, "value");
			}
			else if (others > 0)
			{
				// the line was for the other row alone: this one shows its own again
				writeRgba(row, readRgba(row), null);
			}
			else
			{
				// Keep the last good color so the swatch never flickers mid-typing.
				field.classList.add("is-invalid");
			}
		}
		else if (field.className.indexOf("kf-hex") !== -1)
		{
			var typed = hexToRgb(field.value);
			if (typed === null)
			{
				field.classList.add("is-invalid");
			}
			else
			{
				writeRgba(row, [typed[0], typed[1], typed[2], readRgba(row)[3]], "hex");
			}
		}

		renderOutput();
	}

	/* ---------- clipboard ---------- */

	function copyBox(box, label)
	{
		if (box === null || box.classList.contains("is-empty"))
		{
			setHint("Nothing to copy in the " + label + " box yet.", true);
			return;
		}

		var text = box.textContent;
		var count = text.split("\n").length;

		copyText(text).then(function ()
		{
			setHint(label === "bind" ? "Bind line copied." : count + " " + label + " lines copied.");
		}, function ()
		{
			setHint("Could not copy \u2014 select the text and copy manually.", true);
		});
	}

	/* ---------- wiring ---------- */

	function init()
	{
		rowsBox = document.getElementById("kf-rows");
		keyField = document.getElementById("kf-key");
		actionField = document.getElementById("kf-action");
		bindBox = document.getElementById("kf-output-bind");
		cmdsBox = document.getElementById("kf-output-cmds");
		feedBox = document.getElementById("kf-feed");
		hint = document.getElementById("kf-hint");
		setHint = window.UI.hint(hint);

		if (rowsBox === null || bindBox === null)
		{
			return;
		}

		optionFields.msgTime = document.getElementById("kf-msgtime");
		optionFields.lineCount = document.getElementById("kf-lines");
		resetOptions();

		renderRows(DEFAULT_ROWS);
		buildPreview();
		renderOutput();

		measureIcons().then(function ()
		{
			iconsReady = true;
			buildPreview();
		});

		rowsBox.addEventListener("input", onRowInput);

		["msgTime", "lineCount"].forEach(function (key)
		{
			var field = optionFields[key];
			if (field === null)
			{
				return;
			}
			var spec = OPTIONS[key];
			window.Decimal.attach(field, { min: spec.min, max: spec.max, step: 1, integer: spec.integer,
				buttons: true, label: spec.label });
			field.addEventListener("input", function () { onOptionInput(key); });
			field.addEventListener("blur", function () { onOptionBlur(key); });
		});

		if (keyField !== null)
		{
			keyField.addEventListener("input", renderOutput);
		}
		if (actionField !== null)
		{
			actionField.addEventListener("input", renderOutput);
		}

		// Leaving an unparsable value behind restores the last good numbers,
		// and a value field shows what it was read as (a pasted line, its values).
		rowsBox.addEventListener("focusout", function (event)
		{
			var field = event.target;
			if (field.classList.contains("is-invalid") || field.classList.contains("kf-value"))
			{
				writeRgba(field.parentNode, readRgba(field.parentNode), null);
			}
		});

		var reset = document.getElementById("kf-reset");
		if (reset !== null)
		{
			reset.addEventListener("click", function ()
			{
				renderRows(DEFAULT_ROWS);
				resetOptions();
				buildPreview();
				renderOutput();
				setHint("Reset to the tab's starting colors and options.");
			});
		}

		var copyBind = document.getElementById("kf-copy-bind");
		if (copyBind !== null)
		{
			copyBind.addEventListener("click", function ()
			{
				copyBox(bindBox, "bind");
			});
		}

		var copyCmds = document.getElementById("kf-copy-cmds");
		if (copyCmds !== null)
		{
			copyCmds.addEventListener("click", function ()
			{
				copyBox(cmdsBox, "console");
			});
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
