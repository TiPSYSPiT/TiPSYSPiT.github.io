/*
 * CoD4 Config Checker
 * Scans a pasted config for disallowed DVAR names and disallowed bind/DVAR contents.
 */
(function ()
{
	"use strict";

	var escapeHtml = window.UI.escapeHtml;
	var copyText = window.UI.copyText;
	var setHint = function () {};

	// Exact DVAR names that are not allowed. Cheat menus declare these as
	// aliases with set, so a plain name is enough to catch them.
	var DISALLOWED_DVARS = [
		"con_maxfps", "j_lodBiasRigid", "j_lodBiasSkinned", "j_lodScaleRigid", "j_lodScaleSkinned",
		"j_polygonOffsetBias", "aim.autoaim", "aimbot", "chams", "hax_aimbot", "hax_autoshoot",
		"hax_distesp", "hax_killsounds", "hax_killspam", "hax_nameesp", "hax_radar", "hax_stats",
		"hax_wallhack", "Mom_aimbot", "Mom_autoshoot", "Mom_distesp", "Mom_killspam", "Mom_nameesp",
		"Mom_radar", "Mom_stats", "Mom_wallhack", "nameesp", "norecoil", "recoil", "wallhack", "wh",
		"_aimbot", "_autoshoot", "_crosshair", "_crosshairhealth", "_infoenemy", "_killsounds",
		"_killspam", "_nameesp", "_radar", "_simpletrace", "_stats", "_wallhack", "3rdp0", "3rdp1",
		"aaaa", "aaim", "aaim1", "aaoff", "aaon", "aburst", "aburst1", "aburst2", "aburst3",
		"aburst4", "aburst5", "aburst6", "aburst7", "aburst8", "aburst9", "afire", "afov", "afov1",
		"aim", "aimkey", "aimvec", "aim_predict", "aim_speed", "aim_point", "aim_fire", "aim_burst",
		"aim_key", "aim_fov", "akburst", "akburst2", "alias", "anrecoil", "autoaim", "autofire",
		"av2chest", "av2head", "av2neck", "av3chest", "av3head", "av3neck", "avchest", "avex0",
		"avex1", "avexc", "avexh", "avhead", "avneck", "bbbb", "bothelp", "bot_radar", "bot_wallhack",
		"box", "box1", "box2", "box3", "bull", "bull1", "bun", "bun1", "bunny", "c0", "c0f", "c1",
		"c10", "c11", "c12", "c13", "c14", "c15", "c16", "c17", "c18", "c19", "c2", "c20", "c3", "c4",
		"c5", "c6", "c7", "c8", "c9", "cccc", "cheats", "com_cameraMode", "com_dropsim", "con",
		"con1", "cu_aimbot", "cu_norecoil", "cu_wallhack", "cu_nameesp", "cu_distanceesp",
		"cu_autoshoot", "dance0", "dance1", "dance2", "dddd", "dev1", "deva", "devb", "eeee", "esp",
		"esp_all", "esp_names", "esp_off", "esp_weapons", "fb", "fb1", "fb2", "fb3", "ff", "ff+",
		"ffff", "fire", "fog", "fog1", "fov", "fov_135", "fov_15", "fov_180", "fov_25", "fov_35",
		"fov_360", "fov_45", "fov_5", "fov_90", "fov_off", "fov160", "fov80", "fw", "fw1", "gggg",
		"glow", "gre", "gre1", "guid", "gun", "gun1", "help", "hhhh", "ignorewalls", "iiii", "jjjj",
		"key", "key1", "key2", "key3", "m0", "m1", "m10", "m11", "m12", "m13", "m14", "m15", "m16",
		"m17", "m18", "m19", "m2", "m20", "m3", "m4", "m4burst", "m4burst2", "m5", "m6", "m60burst",
		"m60burst2", "m7", "m8", "m9", "melee", "mode", "mom_KillSounds", "names", "nofx", "ogc_aim",
		"ogc_bot", "ogc_fov", "ogc_glow", "ogc_mode", "ogc_names", "ogc_trans", "ogc_wall",
		"ogc_weapons", "pesp", "pINgpredict", "pistolburst", "pistolburst2", "por", "por1", "predict",
		"predict_33", "predict_40", "predict_45", "predict_50", "predict_55", "predict_60",
		"predict_65", "predict_off", "quiet", "radar", "radarconf", "recoil1", "rfog", "rscope",
		"safe", "script1", "sesp0", "sesp1", "shoot", "sky", "sky1", "smok0", "smok1", "spIN",
		"spIN1", "spIN2", "stopspIN", "team", "team0", "team1", "teamcheck", "thirdp", "thirdpcfg",
		"thrd", "thrd1", "thrd2", "thrd3", "thrd4", "thrd5", "tp", "tp1", "tp2", "tp3", "tq", "tq1",
		"tq2", "tq3", "tree", "tree1", "trigger", "vec", "vec_crouch", "vec_prone", "vec_stand",
		"vec1", "w_bot", "w_chams", "w_cross", "w_fog", "w_pbss", "w_recoil", "w_scope", "w_wallhack",
		"w_walls", "wall", "wallsm", "weapons", "wf", "wf1", "wf2", "wf3", "wh1", "wh2", "wh3",
		"winamp", "wwall", "wwall1", "_aimkey", "_aim_key"
	];

	// Substrings that are not allowed inside a bind action or a DVAR value.
	var DISALLOWED_CONTENTS = [
		"aim", "chams", "esp", "health", "info", "key", "kill", "radar", "recoil",
		"trace", "tracker", "vstr", "wall", "wait"
	];

	// Protected DVARs: client settings a server is not allowed to overwrite.
	// They are always fine in a config, so they are taken out of the line before
	// the substring rules run. Without that, cg_debugInfoCornerOffset trips the
	// "info" rule purely because of the letters in its name.
	var PROTECTED_DVARS = [
		"cg_chatHeight", "cg_chatTime", "cg_debugInfoCornerOffset", "cg_drawBreathHint",
		"cg_drawFPS", "cg_drawLagometer", "cg_drawMantleHint", "cg_fov", "cg_fovScale",
		"cg_hudChatPosition", "cg_hudProneY", "cg_hudSayPosition", "cg_teamChatsOnly",
		"cl_mouseAccel", "com_maxfps", "compassFriendlyHeight", "compassFriendlyWidth",
		"compassObjectiveHeight", "compassObjectiveWidth", "compassObjectiveIconHeight",
		"compassObjectiveIconWidth", "compassPlayerHeight", "compassPlayerWidth",
		"r_aspectRatio", "r_displayRefresh", "r_gamma", "r_inGameVideo", "r_mode",
		"r_vsync", "snd_volume", "ui_connectScreenTextGlowColor", "waypointIconHeight",
		"waypointIconWidth"
	];

	// Ordinary Promod menu calls that read like a banned word: the killspec
	// entry of the B4 menu carries "kill" in its name. Masked the same way as
	// the protected DVARs, and deliberately narrow -- "killspec" on its own is
	// still judged by the substring rules, only the menu call is exempt.
	var PROTECTED_PATTERNS = [
		/quickpromod\s+killspec/g
	];

	// Pre-lowercased lookups so we do not re-lowercase inside the scan loop.
	var DVAR_BY_LOWER = {};     // lower-case name -> the name as listed
	DISALLOWED_DVARS.forEach(function (v) { DVAR_BY_LOWER[v.toLowerCase()] = v; });
	var CONTENTS_LOWER = DISALLOWED_CONTENTS.map(function (v) { return v.toLowerCase(); });
	var PROTECTED_LOWER = PROTECTED_DVARS.map(function (v) { return v.toLowerCase(); });
	var BLANKS = PROTECTED_LOWER.map(function (v) { return new Array(v.length + 1).join(" "); });

	var SET_COMMANDS = { set: true, seta: true, setu: true, sets: true };
	// Free text where a banned word is usually harmless ("^1Killer", "Kill Zone",
	// mp_killhouse, "say need a radar"): shown for review, not as a violation.
	var REVIEW_DVARS = { name: true, sv_hostname: true, ui_mapname: true, mapname: true };
	var CHAT_COMMANDS = { say: true, say_team: true };
	var TOGGLE_COMMANDS = { toggle: true, togglep: true };
	// Commands that are themselves on the contents list ("vstr", "wait").
	var LISTED_COMMANDS = { vstr: true, wait: true };

	var MAX_SNIPPET = 300;
	var MAX_FILE_BYTES = 2 * 1024 * 1024;
	var DOWNLOAD_FILE_NAME = "config_mp.cfg";   // until a file is loaded: then its own name
	var DOWNLOAD_ENCODING = "windows-1252";     // of pasted text: the code page the game reads its configs in
	var HIGHLIGHT_DEBOUNCE_MS = 120;


	var input = null;
	var output = null;
	var gutter = null;
	var gutterBox = null;
	var highlights = null;
	var hint = null;
	var fileInput = null;
	var uploadBtn = null;
	var copyBtn = null;
	var downloadBtn = null;

	var downloadName = DOWNLOAD_FILE_NAME;
	var loadedEncoding = DOWNLOAD_ENCODING;     // a loaded UTF-8 file is written back as UTF-8
	var listedLines = [];           // the lines the shown findings were made from

	var gutterLines = -1;
	var highlightsOn = false;
	var highlightTimer = null;

	/* ---------- scanning ---------- */

	function snippet(line)
	{
		var text = line.length > MAX_SNIPPET ? line.slice(0, MAX_SNIPPET) + " …" : line;
		return escapeHtml(text);
	}

	// The engine's split of a line into commands (Cbuf_ExecuteBuffer, kisak
	// qcommon/cmd.cpp): at a ";" outside quotes, every " counting, also an
	// escaped one. A "//" does not stop it: in "// note; seta wh 1" the
	// second command runs.
	function splitCommands(text)
	{
		var out = [];
		var start = 0;
		var quotes = 0;
		for (var i = 0; i < text.length; i++)
		{
			var ch = text.charAt(i);
			if (ch === '"')
			{
				quotes++;
			}
			if ((ch === ";" && quotes % 2 === 0) || ch === "\n" || ch === "\r")
			{
				out.push(text.slice(start, i));
				start = i + 1;
				quotes = 0;
			}
		}
		out.push(text.slice(start));
		return out;
	}

	function isBlank(ch)
	{
		var code = ch.charCodeAt(0);
		return code <= 32 && code !== 20 && code !== 21 && code !== 22;   // Cmd_IsWhiteSpaceChar
	}

	function commentAt(text, i)
	{
		return text.charAt(i) === "/" && (text.charAt(i + 1) === "/" || text.charAt(i + 1) === "*");
	}

	// The engine's arguments of one command (Cmd_TokenizeStringInternal): "//"
	// before a token ends the command, "/* */" is skipped, a quoted token runs
	// to the next quote (\" keeps a quote), any other token to a blank or a
	// comment.
	function tokenize(text)
	{
		var argv = [];
		var i = 0;
		var n = text.length;
		for (;;)
		{
			while (i < n && isBlank(text.charAt(i)))
			{
				i++;
			}
			if (i >= n || (text.charAt(i) === "/" && text.charAt(i + 1) === "/"))
			{
				return argv;
			}
			if (text.charAt(i) === "/" && text.charAt(i + 1) === "*")
			{
				var end = text.indexOf("*/", i + 2);
				if (end === -1)
				{
					return argv;
				}
				i = end + 2;
				continue;
			}
			var token = "";
			if (text.charAt(i) === '"')
			{
				i++;
				while (i < n && text.charAt(i) !== '"')
				{
					if (text.charAt(i) === "\\" && text.charAt(i + 1) === '"')
					{
						i++;
					}
					token += text.charAt(i);
					i++;
				}
				argv.push(token);
				i++;   // past the closing quote
			}
			else
			{
				var from = i;
				do
				{
					i++;
				}
				while (i < n && !isBlank(text.charAt(i)) && !commentAt(text, i));
				argv.push(text.slice(from, i));
			}
		}
	}

	// Blanks out every protected DVAR name, keeping the length so nothing else
	// shifts, so that only the rest of the line is judged by the substring rules.
	function maskProtected(lower)
	{
		for (var i = 0; i < PROTECTED_LOWER.length; i++)
		{
			var name = PROTECTED_LOWER[i];
			var at = lower.indexOf(name);
			while (at !== -1)
			{
				lower = lower.slice(0, at) + BLANKS[i] + lower.slice(at + name.length);
				at = lower.indexOf(name, at + name.length);
			}
		}

		for (var p = 0; p < PROTECTED_PATTERNS.length; p++)
		{
			lower = lower.replace(PROTECTED_PATTERNS[p], function (hit)
			{
				return new Array(hit.length + 1).join(" ");
			});
		}

		return lower;
	}

	function findDisallowedContent(value)
	{
		var lower = maskProtected(value.toLowerCase());
		for (var i = 0; i < CONTENTS_LOWER.length; i++)
		{
			if (lower.indexOf(CONTENTS_LOWER[i]) !== -1)
			{
				return DISALLOWED_CONTENTS[i];
			}
		}
		return null;
	}

	function isProtected(lower)
	{
		for (var i = 0; i < PROTECTED_LOWER.length; i++)
		{
			if (lower === PROTECTED_LOWER[i]) { return true; }
		}
		return false;
	}

	function findDisallowedDvar(name)
	{
		var lower = name.toLowerCase();
		if (isProtected(lower)) { return null; }   // protected wins over the ban list

		return DVAR_BY_LOWER.hasOwnProperty(lower) ? DVAR_BY_LOWER[lower] : null;
	}

	function splitLines(text)
	{
		return text.split(/\r\n|\r|\n/);
	}

	function lineActions(lineNumber)
	{
		return '<div class="line-actions">' +
			'<a href="#" class="line-action jump-line" data-line="' + lineNumber +
			'">Jump to this line</a>' +
			'<a href="#" class="line-action remove-line" data-line="' + lineNumber +
			'">Remove this line</a>' +
			"</div>";
	}

	// The findings of one command. inBind: a command inside a bind's action,
	// whose text the contents rule has already judged as a whole, so only the
	// DVAR name rule runs on it.
	function checkCommand(argv, add, inBind)
	{
		var command = argv[0].toLowerCase();
		var bad;

		if (command === "bind")
		{
			if (argv.length < 3 || inBind)
			{
				return;
			}
			var action = argv.slice(2).join(" ");
			bad = findDisallowedContent(action);
			if (bad !== null)
			{
				// the same check without the text say / say_team only print
				var withoutChat = splitCommands(action).map(function (part)
				{
					var words = tokenize(part);
					return words.length > 0 && CHAT_COMMANDS[words[0].toLowerCase()] ? words[0] : part;
				}).join(";");
				var badCommand = findDisallowedContent(withoutChat);
				if (badCommand !== null)
				{
					add("orange", "Disallowed BIND contents", badCommand);
				}
				else
				{
					add("review", "Review: banned word in chat text", bad);
				}
			}
			// what the key runs, command by command
			splitCommands(action).forEach(function (part)
			{
				var inner = tokenize(part);
				if (inner.length > 0)
				{
					checkCommand(inner, add, true);
				}
			});
			return;
		}

		if (SET_COMMANDS[command] || TOGGLE_COMMANDS[command])
		{
			if (argv.length < 2)
			{
				return;
			}
			bad = findDisallowedDvar(argv[1]);
			if (bad !== null)
			{
				add("red", "Disallowed DVAR name", bad);
			}
			if (SET_COMMANDS[command] && argv.length > 2 && !inBind)
			{
				bad = findDisallowedContent(argv.slice(2).join(" "));
				if (bad !== null && REVIEW_DVARS[argv[1].toLowerCase()])
				{
					add("review", "Review: banned word in a name", bad);
				}
				else if (bad !== null)
				{
					add("orange", "Disallowed DVAR contents", bad);
				}
			}
			return;
		}

		if (LISTED_COMMANDS[command])
		{
			if (!inBind)
			{
				add("orange", "Disallowed command", command);
			}
			return;
		}

		// "name value" sets a DVAR that exists, like set.
		bad = findDisallowedDvar(argv[0]);
		if (bad !== null)
		{
			add("red", "Disallowed DVAR name", bad);
		}
	}

	// Returns findings as data so the result list and the highlight layer are
	// always driven by the same scan.
	function scan(lines)
	{
		var findings = [];

		for (var i = 0; i < lines.length; i++)
		{
			var line = lines[i].trim();
			if (line === "")
			{
				continue;
			}
			var lineNumber = i + 1;
			var seen = {};
			var add = function (severity, label, term)
			{
				var key = severity + "|" + label + "|" + term.toLowerCase();
				if (!seen[key])
				{
					seen[key] = true;
					findings.push({ line: lineNumber, severity: severity, label: label, term: term, text: line });
				}
			};

			splitCommands(line).forEach(function (command)
			{
				var argv = tokenize(command);
				if (argv.length > 0)
				{
					checkCommand(argv, add, false);
				}
			});
		}

		return findings;
	}

	function renderFindings(findings)
	{
		var items = [];

		for (var i = 0; i < findings.length; i++)
		{
			var f = findings[i];
			items.push('<li class="' + f.severity + '">Line ' + f.line + ": " + f.label +
				" <em>" + escapeHtml(f.term) + "</em><pre>" + snippet(f.text) + "</pre>" +
				lineActions(f.line) + "</li>");
		}

		return items.join("");
	}

	/* ---------- line number gutter ---------- */

	// The textarea does not soft-wrap (wrap="off"), so one visual row is one config line.
	function renderGutter()
	{
		if (gutter === null || input === null)
		{
			return;
		}

		var count = splitLines(input.value).length;
		if (count !== gutterLines)
		{
			var numbers = new Array(count);
			for (var i = 0; i < count; i++)
			{
				numbers[i] = i + 1;
			}
			gutter.textContent = numbers.join("\n");
			gutterLines = count;

			if (gutterBox !== null)
			{
				// Widen the gutter once the line count needs another digit.
				gutterBox.style.width = "calc(" + String(count).length + "ch + 24px)";
			}
		}

		syncScroll();
	}

	function syncScroll()
	{
		if (input === null)
		{
			return;
		}

		if (gutter !== null)
		{
			gutter.style.transform = "translateY(" + (-input.scrollTop) + "px)";
		}

		if (highlights !== null)
		{
			highlights.style.transform = "translate(" + (-input.scrollLeft) + "px, " +
				(-input.scrollTop) + "px)";
		}
	}

	/* ---------- highlight layer ---------- */

	// A line with several findings is painted with the most severe color.
	var SEVERITY_RANK = { review: 1, orange: 2, red: 3 };

	function severityByLine(findings)
	{
		var map = {};

		for (var i = 0; i < findings.length; i++)
		{
			var f = findings[i];
			if (!map[f.line] || SEVERITY_RANK[f.severity] > SEVERITY_RANK[map[f.line]])
			{
				map[f.line] = f.severity;
			}
		}

		return map;
	}

	function renderHighlights(lines, findings)
	{
		if (highlights === null)
		{
			return;
		}

		if (!highlightsOn)
		{
			highlights.innerHTML = "";
			return;
		}

		var map = severityByLine(findings);
		var rows = new Array(lines.length);

		for (var i = 0; i < lines.length; i++)
		{
			var severity = map[i + 1];
			// A zero width space keeps blank rows one line tall.
			var text = lines[i] === "" ? "&#8203;" : escapeHtml(lines[i]);
			rows[i] = severity
				? '<div class="hl-' + severity + '">' + text + "</div>"
				: "<div>" + text + "</div>";
		}

		highlights.innerHTML = rows.join("");
		syncScroll();
	}

	// Keeps the colors and the findings (with their line numbers) in step
	// while the config is edited after a scan.
	function refreshHighlights()
	{
		if (input === null || !highlightsOn)
		{
			return;
		}

		checkCfg();
	}

	function queueHighlightRefresh()
	{
		window.clearTimeout(highlightTimer);
		highlightTimer = window.setTimeout(refreshHighlights, HIGHLIGHT_DEBOUNCE_MS);
	}

	// Pasting a whole config leaves the caret at the very end, so the view sits at
	// the bottom of the file. Jump back to the start of line 1 instead.
	function scrollToStart()
	{
		if (input === null)
		{
			return;
		}

		if (input.setSelectionRange)
		{
			input.setSelectionRange(0, 0);
		}
		input.scrollTop = 0;
		input.scrollLeft = 0;
		syncScroll();
	}

	/* ---------- status line ---------- */

	function showResultTools(show)
	{
		if (copyBtn !== null)
		{
			copyBtn.hidden = !show;
		}
		if (downloadBtn !== null)
		{
			downloadBtn.hidden = !show;
		}
	}

	/* ---------- actions ---------- */

	function checkCfg()
	{
		if (input === null || output === null)
		{
			return;
		}

		renderGutter();

		if (input.value.trim() === "")
		{
			output.innerHTML = "";
			output.hidden = true;
			showResultTools(false);
			highlightsOn = false;
			renderHighlights([], []);
			return;
		}

		var lines = splitLines(input.value);
		var findings = scan(lines);
		listedLines = lines;

		output.innerHTML = findings.length > 0
			? renderFindings(findings)
			: '<li class="green">Your config is clean. Congratulations!</li>';
		output.hidden = false;
		showResultTools(true);

		// Coloring starts with the first scan and then tracks further edits.
		highlightsOn = true;
		renderHighlights(lines, findings);
	}

	// Character offsets of one line inside the textarea value.
	function lineRange(lineNumber)
	{
		var value = input.value;
		var start = 0;
		var newline;

		for (var i = 1; i < lineNumber; i++)
		{
			newline = value.indexOf("\n", start);
			if (newline === -1)
			{
				return null;
			}
			start = newline + 1;
		}

		newline = value.indexOf("\n", start);
		return { start: start, end: newline === -1 ? value.length : newline };
	}

	function jumpToLine(lineNumber)
	{
		if (input === null || lineNumber < 1)
		{
			return;
		}

		var range = lineRange(lineNumber);
		if (range === null)
		{
			return;
		}

		// Focusing brings the editor itself back into view if it is scrolled off.
		input.focus();
		if (input.setSelectionRange)
		{
			input.setSelectionRange(range.start, range.end);
		}

		var style = window.getComputedStyle(input);
		var lineHeight = parseFloat(style.lineHeight) || 0;
		var paddingTop = parseFloat(style.paddingTop) || 0;
		var centered = paddingTop + (lineNumber - 1) * lineHeight -
			(input.clientHeight - lineHeight) / 2;

		input.scrollTop = centered > 0 ? centered : 0;
		input.scrollLeft = 0;
		syncScroll();
	}

	function removeLine(lineNumber)
	{
		if (input === null)
		{
			return;
		}

		var index = lineNumber - 1;
		// Re-read the textarea instead of trusting a cached copy, so manual edits are not lost.
		var lines = splitLines(input.value);
		if (index < 0 || index >= lines.length)
		{
			return;
		}
		// The list may be older than the text (an edit within the refresh delay):
		// only remove the line the finding was made from.
		if (lines[index] !== listedLines[index])
		{
			checkCfg();
			setHint("The config changed, so the list was updated. Try again.", true);
			return;
		}

		lines.splice(index, 1);
		input.value = lines.join("\n");
		checkCfg();
	}

	// The text is no longer the loaded file's (it was cleared, or a paste took
	// its place): the download gets the usual name and encoding again.
	function resetSource()
	{
		downloadName = DOWNLOAD_FILE_NAME;
		loadedEncoding = DOWNLOAD_ENCODING;
	}

	function loadFile(file)
	{
		if (!file)
		{
			return;
		}

		if (!/\.cfg$/i.test(file.name))
		{
			setHint("Only .cfg files can be loaded.", true);
			return;
		}

		if (file.size > MAX_FILE_BYTES)
		{
			setHint("That file is too large for a config (max 2 MB).", true);
			return;
		}

		window.UI.readConfigFile(file).then(function (loaded)
		{
			input.value = loaded.text;
			loadedEncoding = loaded.encoding;
			downloadName = file.name;
			checkCfg();
			scrollToStart();
			setHint("Loaded " + file.name + (loaded.utf16 ? " (UTF-16; Download writes it as Windows-1252, which the game reads)."
				: loaded.encoding === "windows-1252" ? " (Windows-1252)." : "."));
		}, function ()
		{
			setHint("That file could not be read.", true);
		});
	}

	function copyConfig()
	{
		copyText(input.value).then(function ()
		{
			setHint("Config copied to clipboard.");
		}, function ()
		{
			setHint("Could not copy — select the text and copy manually.", true);
		});
	}

	function downloadConfig()
	{
		var out = window.UI.configBlob(input.value, loadedEncoding);
		window.UI.saveBlob(out.blob, downloadName);
		setHint(out.lost > 0
			? "Downloaded " + downloadName + "; " + out.lost + " character(s) Windows-1252 does not have became ?."
			: "Downloaded " + downloadName + ".", out.lost > 0);
	}

	/* ---------- wiring ---------- */

	function init()
	{
		input = document.getElementById("cfg");
		output = document.getElementById("violations");
		gutter = document.getElementById("gutter");
		gutterBox = document.querySelector(".gutter-box");
		highlights = document.getElementById("highlights");
		hint = document.getElementById("hint");
		setHint = window.UI.hint(hint);
		fileInput = document.getElementById("file");
		uploadBtn = document.getElementById("upload");
		copyBtn = document.getElementById("copy");
		downloadBtn = document.getElementById("download");

		if (input === null || output === null)
		{
			return;
		}

		renderGutter();
		input.addEventListener("input", function ()
		{
			if (input.value === "")
			{
				resetSource();
			}
			renderGutter();
			queueHighlightRefresh();
		});
		input.addEventListener("scroll", syncScroll);

		input.addEventListener("paste", function ()
		{
			// A paste over everything is another config, not the loaded file.
			if (input.selectionStart === 0 && input.selectionEnd === input.value.length)
			{
				resetSource();
			}
			// The pasted text only lands after this event, so rewind on the next tick.
			window.setTimeout(scrollToStart, 0);
		});

		// Scan is a plain button and the config field has no name: nothing here
		// can be submitted, so the config never leaves the page. Should the
		// form be submitted all the same, that only scans too.
		var scanBtn = document.getElementById("scan");
		if (scanBtn !== null)
		{
			scanBtn.addEventListener("click", checkCfg);
			if (scanBtn.form)
			{
				scanBtn.form.addEventListener("submit", function (event)
				{
					event.preventDefault();
					checkCfg();
				});
			}
		}

		// Delegated handler: no inline onclick, so the line number can never be injected.
		output.addEventListener("click", function (event)
		{
			var link = event.target.closest ? event.target.closest("a.line-action") : null;
			if (link === null)
			{
				return;
			}

			event.preventDefault();
			var lineNumber = parseInt(link.getAttribute("data-line"), 10);

			if (link.className.indexOf("jump-line") !== -1)
			{
				jumpToLine(lineNumber);
			}
			else
			{
				removeLine(lineNumber);
			}
		});

		if (uploadBtn !== null && fileInput !== null)
		{
			uploadBtn.addEventListener("click", function ()
			{
				fileInput.click();
			});

			fileInput.addEventListener("change", function ()
			{
				loadFile(fileInput.files[0]);
				// Reset so picking the same file again still fires a change event.
				fileInput.value = "";
			});
		}

		if (copyBtn !== null)
		{
			copyBtn.addEventListener("click", copyConfig);
		}

		if (downloadBtn !== null)
		{
			downloadBtn.addEventListener("click", downloadConfig);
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
