/*
 * CoD2 config checker: reads a pasted or loaded .cfg (it never leaves the
 * browser) and reports, per line, what the game will do with it. The dvars are
 * window.COD2_DVARS (js/cod2/dvars-data.js), the commands window.COD2_CONFIG
 * (js/cod2/config-data.js) and the key names window.COD2_NAMES.keys.
 *
 * How the game runs a config, mirrored here (CoD2 1.3, see the proofs in
 * config-data.js):
 *   - A line splits into commands at ; outside quotes; // and block comments
 *     are comments inside one command, so a ; after // still starts one.
 *   - set / seta / sets / setu and a bare "dvar value" set a dvar. A value the
 *     dvar does not take is rejected: out of range, the old value stays; not
 *     one of its choices, the dvar goes back to its default; read-only and write-protected dvars take nothing;
 *     cheat protected ones nothing without sv_cheats 1; latched ones change on
 *     the next restart. Numbers are read like atoi / atof, so text reads as 0.
 *     Where CoD2x patches a dvar's range (cl_maxpackets up to 125), a value
 *     only one of the two builds takes is listed as that, not as an error.
 *   - A quote that is not closed takes the rest of the line into its word, a ;
 *     and a // too.
 *   - The game writes a few dvars a config cannot set (cl_punkbuster) into
 *     config_mp.cfg itself: such a line is no error.
 *   - The last line that sets a dvar or binds a key wins.
 */
(function ()
{
	"use strict";

	var el = window.UI.el;
	var setHint = function () {};

	var DEBOUNCE_MS = 150;
	var SHOWN_MAX = 500;        // findings drawn in the list at most; the filters narrow it
	var SET_COMMANDS = { set: true, seta: true, sets: true, setu: true };

	// Categories in the summary, worst first. tone: the color of the finding.
	var CATEGORIES = [
		{ id: "syntax", label: "Syntax", tone: "red", comment: true },
		{ id: "value", label: "Invalid value", tone: "red", comment: true },
		{ id: "locked", label: "Locked", tone: "red", comment: true },
		{ id: "cheat", label: "Cheat protected", tone: "orange", comment: true },
		{ id: "unknown", label: "Unknown", tone: "plain", comment: false },
		{ id: "zpam", label: "zPAM", tone: "plain", comment: false },
		{ id: "cod2x", label: "CoD2x enforced", tone: "plain", comment: false },
		{ id: "duplicate", label: "Duplicate", tone: "plain", comment: true },
		{ id: "latched", label: "After restart", tone: "plain", comment: false },
		{ id: "note", label: "Read as", tone: "plain", comment: false },
		{ id: "info", label: "Info", tone: "plain", comment: false }
	];

	// One line per kind of finding, for the "Example" button.
	var EXAMPLE = [
		"// Example config with a few problems",
		"unbindall",
		"bind TAB \"+scores\"",
		"bind MOUSE1 \"+attack\"",
		"bind F5 \"say ^1gg; say ^2wp\"",
		"bind MOUSEX \"+attack\"",
		"seta name \"^1Player\"",
		"seta com_maxfps \"250\"",
		"seta sensitivity \"2.5\"",
		"seta sensitivity \"3\"",
		"seta r_gamma \"5\"",
		"seta cg_drawFPS \"Simple\"",
		"seta cg_drawFPS \"Fast\"",
		"seta r_fullbright \"1\"",
		"seta cg_fov \"90\"",
		"seta cg_errordecay \"0\"",
		"seta shortversion \"1.4\"",
		"seta m_rinput \"2\"",
		"seta cg_drawCrosshiar \"1\"",
		"set r_picmip abc",
		"seta cl_hideServerIp",
		"seta cl_maxpackets \"125\"",
		"bind F6 \"say ^3hello",
		"// a note; say this runs"
	].join("\n");

	var dvars = {};
	var cod2revOnly = {};       // dvars only the CoD2rev server has
	var dvarNames = [];
	var commandNames = [];      // as the game lists them, for "did you mean"
	var commands = {};

	var input = null;
	var resultBox = null;
	var summaryBox = null;
	var searchBox = null;
	var countBox = null;
	var emptyBox = null;
	var cleanedBox = null;
	var fileName = "config_mp.cfg";
	var findings = [];
	var lines = [];
	var activeCategory = "";
	var timer = 0;

	/* ---------- reading the config ---------- */

	// The commands of one line, as the game splits them (Cbuf_Execute): at a ;
	// outside quotes, every quote counting. A // does not stop it: in
	// "// note; quit" the quit runs.
	function splitCommands(line)
	{
		var parts = [];
		var start = 0;
		var quotes = 0;
		for (var i = 0; i < line.length; i++)
		{
			var c = line.charAt(i);
			if (c === "\"")
			{
				quotes++;
			}
			else if (c === ";" && quotes % 2 === 0)
			{
				parts.push(line.slice(start, i));
				start = i + 1;
				quotes = 0;
			}
		}
		parts.push(line.slice(start));
		return parts;
	}

	// Blank for the tokenizer: up to a space, and every byte from 0x80 on (a
	// signed char), so an accented letter outside quotes splits a word.
	function isBlank(c)
	{
		var code = c.charCodeAt(0);
		return code <= 32 || code >= 128;
	}

	// The words of one command (Cmd_TokenizeString): blanks, // (the rest of
	// the command) and /* */ are skipped (the block ends at the first */ after
	// its /, so /*/ is a whole one); a quoted word runs to the next quote
	// (\" keeps a quote) or to the end; any other word to a blank, a quote or a
	// comment. comment: a // or an unclosed /* ended the command; openQuote: the
	// last word began with a quote that nothing closes.
	function tokenize(command)
	{
		var argv = [];
		var i = 0;
		var n = command.length;
		for (;;)
		{
			while (i < n && isBlank(command.charAt(i)))
			{
				i++;
			}
			if (i >= n)
			{
				return { argv: argv, comment: false, openQuote: false };
			}
			if (command.charAt(i) === "/" && command.charAt(i + 1) === "/")
			{
				return { argv: argv, comment: true, openQuote: false };
			}
			if (command.charAt(i) === "/" && command.charAt(i + 1) === "*")
			{
				var end = command.indexOf("*/", i + 1);
				if (end === -1)
				{
					return { argv: argv, comment: true, openQuote: false };
				}
				i = end + 2;
				continue;
			}
			var word = "";
			if (command.charAt(i) === "\"")
			{
				for (i++; i < n && command.charAt(i) !== "\""; i++)
				{
					if (command.charAt(i) === "\\" && command.charAt(i + 1) === "\"")
					{
						i++;
					}
					word += command.charAt(i);
				}
				if (i >= n)
				{
					argv.push(word);
					return { argv: argv, comment: false, openQuote: true };
				}
				i++;
			}
			else
			{
				while (i < n && !isBlank(command.charAt(i)) && command.charAt(i) !== "\"" &&
					!(command.charAt(i) === "/" && (command.charAt(i + 1) === "/" || command.charAt(i + 1) === "*")))
				{
					word += command.charAt(i);
					i++;
				}
			}
			argv.push(word);
		}
	}

	// Each command of a text (a line, or what a bind runs) with its words;
	// afterComment: it follows a // on the same line, so it runs although it
	// looks commented out.
	function commandsOf(text)
	{
		var afterComment = false;
		return splitCommands(text).map(function (part)
		{
			var t = tokenize(part);
			var out = { text: part, argv: t.argv, afterComment: afterComment, openQuote: t.openQuote };
			afterComment = afterComment || t.comment;
			return out;
		});
	}

	/* ---------- checks ---------- */

	// A range in words (limits and rangeText: js/cod2/ui.js).
	function rangeText(lim)
	{
		return lim.min !== null && lim.min === lim.max ? "only " + lim.min : window.COD2_UI.rangeText(lim);
	}

	function inRange(n, lim)
	{
		return !((lim.min !== null && n < lim.min) || (lim.max !== null && n > lim.max));
	}

	// The range CoD2x patches into a dvar's registration, or null where it keeps the game's.
	function cod2xLimits(d)
	{
		var x = d.x && d.x.cod2x;
		if (!x || (x.min === undefined && x.max === undefined))
		{
			return null;
		}
		return window.COD2_UI.limits(x.min !== undefined ? x.min : d.mn, x.max !== undefined ? x.max : d.mx);
	}

	// The choice the game picks for an enum value (Dvar_StringToEnum): the
	// name (any case); else a number that is an index; else, for a number
	// only, the first choice it starts; else none (-1). An empty value is
	// index 0.
	function enumIndex(choices, v)
	{
		var lower = v.toLowerCase();
		for (var i = 0; i < choices.length; i++)
		{
			if (String(choices[i]).toLowerCase() === lower)
			{
				return i;
			}
		}
		if (!/^\d*$/.test(v))
		{
			return -1;
		}
		var index = v === "" ? 0 : Number(v);
		if (index < choices.length)
		{
			return index;
		}
		for (i = 0; i < choices.length; i++)
		{
			if (String(choices[i]).toLowerCase().indexOf(lower) === 0)
			{
				return i;
			}
		}
		return -1;
	}

	// What the game makes of a value: { problem } when it does not take it as
	// written, { note } when it reads it differently, { build } when only stock
	// 1.3 or only CoD2x takes it (with a note or without), {} when it takes it.
	function checkValue(d, value)
	{
		var v = value.trim();
		var number = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?/;
		var isNumber = number.test(v);
		var n = isNumber ? parseFloat(v.match(number)[0]) : 0;
		var whole = /^[-+]?\d+$/.test(v);
		var lim, patched, stock, cod2x, result;

		switch (d.t)
		{
			case "bool":
				if (!isNumber)
				{
					return { problem: "\"" + v + "\" is not a number; the game reads it as 0 (off)." };
				}
				if (!whole)
				{
					// Dvar_StringToBool: atoi, so only the whole part counts
					return { note: d.n + ": the game reads \"" + v + "\" as " + parseInt(v, 10) + " (" +
						(parseInt(v, 10) !== 0 ? "on" : "off") + "); only the whole number counts." };
				}
				return {};
			case "int":
			case "float":
				if (isNumber && d.t === "int" && !whole)
				{
					n = parseInt(v, 10) || 0;   // atoi: ".5" is 0
				}
				// CoD2x patches a few ranges (cl_maxpackets up to 125): a value may fit one build only
				lim = window.COD2_UI.limits(d.mn, d.mx);
				patched = cod2xLimits(d);
				stock = inRange(n, lim);
				cod2x = patched === null ? stock : inRange(n, patched);
				if (!isNumber)
				{
					return { problem: "\"" + v + "\" is not a number; the game reads it as 0" +
						(stock && cod2x ? "." : !stock && !cod2x ? ", which is out of range, so it is rejected."
							: ", which only " + (stock ? "stock 1.3" : "CoD2x") + " takes (the other rejects it as out of range).") };
				}
				if (!stock && !cod2x)
				{
					return { problem: n + " is out of range (" + rangeText(lim) + (patched === null ? "" : "; CoD2x: " + rangeText(patched)) +
						"); the game rejects it and keeps the old value." };
				}
				result = {};
				if (stock !== cod2x)
				{
					result.build = d.n + ": " + n + " is " + (cod2x
						? "out of the stock 1.3 range (" + rangeText(lim) + ") but in CoD2x's (" + rangeText(patched) +
							"): CoD2x takes it, stock 1.3 rejects it and keeps the old value."
						: "in the stock 1.3 range (" + rangeText(lim) + ") but out of CoD2x's (" + rangeText(patched) +
							"): stock 1.3 takes it, CoD2x rejects it and keeps the old value.");
				}
				if (d.t === "int" && !whole)
				{
					result.note = d.n + ": the game reads \"" + v + "\" as " + n + "; it takes whole numbers only.";
				}
				else if (d.t === "float" && v.match(number)[0] !== v)
				{
					// atof stops at the first character that is no part of a number ("1,5" is 1)
					result.note = d.n + ": the game reads \"" + v + "\" as " + n + "; it stops at \"" +
						v.charAt(v.match(number)[0].length) + "\".";
				}
				return result;
			case "enum":
				var choices = d.v || [];
				if (choices.length === 0)
				{
					return {};   // the choices are not known (set at run time, like r_mode's)
				}
				if (enumIndex(choices, v) !== -1)
				{
					return {};
				}
				return { problem: "\"" + v + "\" is not one of " + choices.join(", ") + "; the game rejects it and sets " +
					d.n + " back to its default" + (d.d !== undefined && d.d !== null && d.d !== "" ? " (" + d.d + ")" : "") + "." };
			case "vec2":
			case "vec3":
			case "vec4":
				var want = Number(d.t.charAt(3));
				var words = v.split(/\s+/).filter(function (w) { return w !== ""; });
				if (words.length < want || words.some(function (w) { return !number.test(w); }))
				{
					return { problem: "Expects " + want + " numbers." };
				}
				return {};
			case "color":
				// Dvar_StringToColor: up to four numbers, a missing one is 0, each
				// clamped to 0-1; the game takes any value.
				var parts = v.split(/\s+/).filter(function (w) { return w !== ""; });
				var read = [];
				for (var i = 0; i < 4 && i < parts.length && number.test(parts[i]); i++)
				{
					read.push(parseFloat(parts[i].match(number)[0]));
				}
				var clamped = read.some(function (x) { return x < 0 || x > 1; });
				if (read.length < 4 || clamped)
				{
					while (read.length < 4)
					{
						read.push(0);
					}
					return { note: d.n + ": the game reads this color as \"" + read.map(function (x)
					{
						return Math.min(1, Math.max(0, x));
					}).join(" ") + "\" (r g b a, each from 0 to 1" + (parts.length < 4 ? "; a missing one is 0" : "") + ")." };
				}
				return {};
			default:
				return {};
		}
	}

	// A close dvar name, for typos; withCommands: a command name as well. The
	// answer is kept per word, as the names do not change.
	var suggested = {};
	var suggestedCount = 0;

	function suggestion(name, withCommands)
	{
		var key = (withCommands ? "c|" : "d|") + name.toLowerCase();
		if (!suggested.hasOwnProperty(key))
		{
			if (suggestedCount > 5000)
			{
				suggested = {};
				suggestedCount = 0;
			}
			suggested[key] = closestName(name, withCommands);
			suggestedCount++;
		}
		return suggested[key];
	}

	function closestName(name, withCommands)
	{
		var lower = name.toLowerCase();
		var best = null;
		var bestDistance = 3;
		(withCommands ? dvarNames.concat(commandNames) : dvarNames).forEach(function (candidate)
		{
			if (Math.abs(candidate.length - lower.length) >= bestDistance)
			{
				return;
			}
			var dist = distance(lower, candidate.toLowerCase(), bestDistance);
			if (dist < bestDistance)
			{
				bestDistance = dist;
				best = candidate;
			}
		});
		return best;
	}

	function distance(a, b, limit)
	{
		var prev = [];
		for (var j = 0; j <= b.length; j++)
		{
			prev[j] = j;
		}
		for (var i = 1; i <= a.length; i++)
		{
			var cur = [i];
			var rowMin = i;
			for (j = 1; j <= b.length; j++)
			{
				cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
				rowMin = Math.min(rowMin, cur[j]);
			}
			if (rowMin >= limit)
			{
				return limit;
			}
			prev = cur;
		}
		return prev[b.length];
	}

	// What is wrong with a key of bind or unbind, or null (the check itself: js/cod2/ui.js).
	function keyProblem(key, command)
	{
		var problem = window.COD2_UI.keyProblem(key);
		if (problem === "nonascii")
		{
			var named = window.COD2_UI.keyName(key);
			return "\"" + key + "\" is no key the game knows by its character" + (named ? " (its name is " + named + ")" : "") +
				", so the " + command + " does nothing.";
		}
		return problem ? "\"" + key + "\" is not a key name, so the " + command + " does nothing." : null;
	}

	// loc: { line, cmd }, the line and which of its commands (0 on).
	function add(loc, category, message, ref)
	{
		findings.push({ line: loc.line, cmd: loc.cmd, category: category, message: message, ref: ref || "" });
	}

	function checkDvar(loc, name, value, seen)
	{
		if (!/^\w+$/.test(name))
		{
			add(loc, "syntax", "\"" + name + "\" is not a valid dvar name (letters, digits and _ only).");
			return;
		}
		var d = dvars[name.toLowerCase()];
		if (!d && cod2revOnly[name.toLowerCase()])
		{
			add(loc, "unknown", cod2revOnly[name.toLowerCase()].n + " only exists on the CoD2rev server (a reverse-engineered " +
				"dedicated server), not in CoD2 1.3, CoD2x or zPAM.");
			return;
		}
		if (!d)
		{
			var close = suggestion(name);
			add(loc, "unknown", name + " is not a CoD2 dvar (stock 1.3, CoD2x or zPAM)" +
				(close ? "; did you mean " + close + "?" : "; set makes it a new dvar, which only a mod would read."));
			return;
		}

		var p = d.p || [];
		var type = p[0];
		var takesIt = true;

		if (value !== null)
		{
			var result = checkValue(d, value);
			if (result.problem)
			{
				add(loc, "value", d.n + ": " + result.problem);
				takesIt = !/rejects/.test(result.problem);
			}
			else
			{
				if (result.build)
				{
					add(loc, "info", result.build);
				}
				if (result.note)
				{
					add(loc, "note", result.note);
				}
			}
		}

		if (d.c === true)
		{
			// The standard reason only repeats the message; keep what it adds (e.g. CoD2x lifting the flag).
			var extra = (p[1] || "").replace(/^Registered with the cheat flag \(0x80\) by .*?\. Only works with sv_cheats 1\.\s*/, "");
			add(loc, "cheat", d.n + " is cheat protected: it has no effect without sv_cheats 1." + (extra ? " " + extra : ""), p[2]);
			takesIt = false;
		}
		else if (type === "Read-only" || type === "Write-protected")
		{
			var locked = d.n + " is " + (type === "Read-only" ? "read-only" : "write-protected") + ": the game ignores this";
			if (d.f !== undefined && (d.f & 0x1))
			{
				// saved (flag 0x1): the game writes the line into config_mp.cfg itself
				add(loc, "info", locked + ", and writes the line into the config itself (the dvar is saved), so it does no harm. " +
					(p[1] || ""), p[2]);
			}
			else
			{
				add(loc, "locked", locked + ". " + (p[1] || ""), p[2]);
			}
			takesIt = false;
		}

		// Only a value the game takes replaces an earlier one.
		var key = d.n.toLowerCase();
		if (takesIt)
		{
			if (seen.dvars[key])
			{
				add(seen.dvars[key], "duplicate", d.n + " is set again in line " + loc.line + "; the later line wins.");
			}
			seen.dvars[key] = loc;
		}
		if (type === "set by zPAM" || type === "zPAM rules")
		{
			add(loc, "zpam", d.n + ": " + p[1], p[2]);
		}
		else if (type === "CoD2x enforced")
		{
			add(loc, "cod2x", d.n + ": " + p[1], p[2]);
		}
		if (d.f !== undefined && (d.f & 0x20))
		{
			add(loc, "latched", d.n + " is latched: a new value applies after a restart of that part of the game " +
				"(vid_restart, snd_restart, net_restart) or of the game. At game start that is no problem.");
		}
	}

	// A command inside a bind or a line; returns nothing, adds findings.
	function checkCommand(loc, tokens, seen, inBind)
	{
		var word = tokens[0];
		var lower = word.toLowerCase();

		if (SET_COMMANDS[lower])
		{
			if (tokens.length < 2)
			{
				add(loc, "syntax", lower + " without a dvar name.");
				return;
			}
			if (tokens.length < 3)
			{
				add(loc, "syntax", lower + " " + tokens[1] + " without a value; the game only prints its usage.");
				return;
			}
			checkDvar(loc, tokens[1], tokens.slice(2).join(" "), inBind ? { dvars: {} } : seen);
			return;
		}

		if (lower === "bind")
		{
			if (inBind)
			{
				return;
			}
			if (tokens.length < 2)
			{
				add(loc, "syntax", "bind without a key.");
				return;
			}
			var keyIssue = keyProblem(tokens[1], "bind");
			if (keyIssue)
			{
				add(loc, "syntax", keyIssue);
				return;
			}
			var k = tokens[1].length === 1 ? tokens[1].toLowerCase() : tokens[1].toUpperCase();
			if (tokens.length > 2)
			{
				if (seen.keys[k])
				{
					add(seen.keys[k], "duplicate", "Key " + tokens[1] + " is bound again in line " + loc.line + "; the last one wins.");
				}
				seen.keys[k] = loc;
				// what the key runs: its commands, as the game splits them on each press
				checkCommands(loc, commandsOf(tokens.slice(2).join(" ")), seen, true);
			}
			return;
		}

		if (lower === "unbind" && tokens.length > 1)
		{
			var issue = keyProblem(tokens[1], "unbind");
			if (issue)
			{
				add(loc, "syntax", issue);
			}
			return;
		}

		if (lower === "unbindall")
		{
			seen.keys = {};
			return;
		}

		if (commands[lower])
		{
			return;
		}

		if (dvars[lower])
		{
			// "dvar value" sets it, a dvar alone prints it.
			if (tokens.length > 1)
			{
				checkDvar(loc, word, tokens.slice(1).join(" "), inBind ? { dvars: {} } : seen);
			}
			return;
		}

		if (/^[+-]/.test(word))
		{
			var action = suggestion(word, true);
			add(loc, "unknown", word + " is not a CoD2 action" + (action ? "; did you mean " + action + "?" : "."));
			return;
		}

		var close = suggestion(word, true);
		add(loc, "unknown", word + " is not a CoD2 command or dvar" +
			(close ? "; did you mean " + close + "?" : "; the game prints \"Unknown command\"."));
	}

	// Commands of one line or bind: a command after a // runs (the ; ends the
	// comment), so it is a finding of its own.
	function checkCommands(loc, list, seen, inBind)
	{
		list.forEach(function (command, index)
		{
			if (command.argv.length === 0)
			{
				return;
			}
			var at = inBind ? loc : { line: loc.line, cmd: index };
			if (command.afterComment)
			{
				add(at, "syntax", "\"" + command.text.trim() + "\" runs: it follows a //, but the ; before it ends the comment" +
					(inBind ? " in what the key runs." : "."));
			}
			if (command.openQuote)
			{
				// Cmd_TokenizeString: the word runs to the end of the line, a ; and a // included
				var word = command.argv[command.argv.length - 1];
				add(at, "syntax", "A \" is not closed" + (inBind ? " in what the key runs" : "") +
					": the game reads the rest of the line as one word, \"" + (word.length > 60 ? word.slice(0, 60) + "…" : word) + "\".");
			}
			checkCommand(at, command.argv, seen, inBind);
		});
	}

	function check(text)
	{
		findings = [];
		lines = text.split(/\r\n|\r|\n/);
		var seen = { dvars: {}, keys: {} };

		lines.forEach(function (line, index)
		{
			checkCommands({ line: index + 1, cmd: 0 }, commandsOf(line), seen, false);
		});

		var order = {};
		CATEGORIES.forEach(function (c, i) { order[c.id] = i; });
		findings.sort(function (a, b) { return a.line - b.line || order[a.category] - order[b.category]; });
	}

	/* ---------- output ---------- */

	function categoryOf(id)
	{
		for (var i = 0; i < CATEGORIES.length; i++)
		{
			if (CATEGORIES[i].id === id)
			{
				return CATEGORIES[i];
			}
		}
		return null;
	}

	function renderSummary()
	{
		summaryBox.textContent = "";
		var counts = {};
		findings.forEach(function (f) { counts[f.category] = (counts[f.category] || 0) + 1; });

		var all = el("button", "btn btn-sm k2-chip" + (activeCategory === "" ? " is-active" : ""), "All " + findings.length);
		all.type = "button";
		all.setAttribute("data-category", "");
		all.setAttribute("aria-pressed", String(activeCategory === ""));
		summaryBox.appendChild(all);

		CATEGORIES.forEach(function (c)
		{
			var button = el("button", "btn btn-sm k2-chip k2-" + c.tone + (activeCategory === c.id ? " is-active" : ""),
				c.label + " " + (counts[c.id] || 0));
			button.type = "button";
			button.disabled = !counts[c.id];
			button.setAttribute("data-category", c.id);
			button.setAttribute("aria-pressed", String(activeCategory === c.id));
			summaryBox.appendChild(button);
		});
	}

	function renderResults()
	{
		var query = searchBox.value.trim().toLowerCase();
		resultBox.textContent = "";
		var shown = 0;
		var list = document.createDocumentFragment();

		findings.forEach(function (f)
		{
			var source = lines[f.line - 1] || "";
			if (activeCategory !== "" && f.category !== activeCategory)
			{
				return;
			}
			if (query !== "" && (f.message + " " + source).toLowerCase().indexOf(query) === -1)
			{
				return;
			}
			shown++;
			if (shown > SHOWN_MAX)
			{
				return;
			}
			var c = categoryOf(f.category);
			var item = el("li", "k2-item k2-" + c.tone);
			var head = el("div", "k2-head");
			var lineButton = el("button", "k2-line", "Line " + f.line);
			lineButton.type = "button";
			lineButton.setAttribute("data-line", String(f.line));
			lineButton.title = "Show this line in the config";
			head.appendChild(lineButton);
			head.appendChild(el("span", c.id === "cheat" ? "dt-cheat" : "dv-tag" + (c.tone === "red" ? " k2-tag-red" : ""), c.label));
			item.appendChild(head);
			item.appendChild(el("code", "k2-source", source.trim()));
			item.appendChild(el("p", "k2-message", f.message));
			if (f.ref)
			{
				item.appendChild(el("p", "k2-ref", f.ref));
			}
			list.appendChild(item);
		});
		if (shown > SHOWN_MAX)
		{
			list.appendChild(el("li", "k2-item k2-more", "The first " + SHOWN_MAX + " of these " + shown +
				" findings are listed; a category or the filter narrows them down. The cleaned config below has all of them."));
		}
		resultBox.appendChild(list);

		var total = lines.join("").trim() === "" ? 0 : findings.length;
		countBox.textContent = shown === total ? total + " findings" : shown + " of " + total + " findings";
		emptyBox.hidden = shown !== 0;
		emptyBox.textContent = input.value.trim() === "" ? "Paste a config or load a .cfg file."
			: findings.length === 0 ? "Nothing to report: every line does what it says."
				: "No finding matches these filters.";
	}

	// The config with the commands that do nothing or break commented out. A
	// // only reaches the next ;, so a line with several commands keeps the
	// others and gets one comment line per command it takes out.
	function cleaned()
	{
		var reasons = {};   // line -> command -> labels
		findings.forEach(function (f)
		{
			if (categoryOf(f.category).comment)
			{
				var byCommand = reasons[f.line] = reasons[f.line] || {};
				var why = byCommand[f.cmd] = byCommand[f.cmd] || [];
				var label = categoryOf(f.category).label.toLowerCase();
				if (why.indexOf(label) === -1)
				{
					why.push(label);
				}
			}
		});
		return lines.map(function (line, i)
		{
			var byCommand = reasons[i + 1];
			if (!byCommand || line.trim() === "")
			{
				return line;
			}
			var parts = splitCommands(line);
			if (parts.length === 1)
			{
				return "// [" + byCommand[0].join(", ") + "] " + line;
			}
			var kept = [];
			var out = [];
			parts.forEach(function (part, cmd)
			{
				if (byCommand[cmd])
				{
					out.push("// [" + byCommand[cmd].join(", ") + "] " + part.trim());
				}
				else
				{
					kept.push(part);
				}
			});
			var rest = kept.join(";").replace(/\s+$/, "");
			if (rest.trim() !== "")
			{
				out.unshift(rest);
			}
			return out.join("\r\n");
		}).join("\r\n");
	}

	function update()
	{
		check(input.value);
		renderSummary();
		renderResults();
		cleanedBox.textContent = cleaned();
	}

	function schedule()
	{
		window.clearTimeout(timer);
		timer = window.setTimeout(update, DEBOUNCE_MS);
	}

	// Selects a line in the textarea and scrolls it into view.
	function showLine(lineNo)
	{
		var text = input.value.split(/\n/);
		var start = 0;
		for (var i = 0; i < lineNo - 1 && i < text.length; i++)
		{
			start += text[i].length + 1;
		}
		var end = start + (text[lineNo - 1] || "").length;
		input.focus();
		input.setSelectionRange(start, end);
		var lineHeight = parseFloat(window.getComputedStyle(input).lineHeight) || 20;
		input.scrollTop = Math.max(0, (lineNo - 3) * lineHeight);
		input.scrollIntoView({ block: "nearest" });
	}

	function download()
	{
		// CoD2 reads a config as Windows-1252 bytes, as it was loaded
		var out = window.UI.configBlob(cleaned(), "windows-1252");
		window.COD2_UI.saveBlob(out.blob, fileName.replace(/\.[^.]*$/, "") + "_checked.cfg");
		if (out.lost > 0)
		{
			setHint(out.lost + " character(s) CoD2 cannot read (not in Windows-1252) were written as ?.", true);
		}
	}

	function init()
	{
		input = document.getElementById("k2-input");
		if (input === null || !window.COD2_DVARS || !window.COD2_CONFIG || !window.COD2_NAMES)
		{
			return;
		}
		window.COD2_DVARS.forEach(function (d)
		{
			// Dvars only the CoD2rev server registers do not exist in the game.
			if (d.s.length === 1 && d.s[0] === "cod2rev")
			{
				cod2revOnly[d.n.toLowerCase()] = d;
				return;
			}
			dvars[d.n.toLowerCase()] = d;
			dvarNames.push(d.n);
		});
		Object.keys(window.COD2_CONFIG.commands).forEach(function (name)
		{
			commands[name.toLowerCase()] = true;
			commandNames.push(name);
		});

		resultBox = document.getElementById("k2-results");
		summaryBox = document.getElementById("k2-summary");
		searchBox = document.getElementById("k2-search");
		countBox = document.getElementById("k2-count");
		emptyBox = document.getElementById("k2-empty");
		cleanedBox = document.getElementById("k2-cleaned");
		setHint = window.UI.hint(document.getElementById("k2-hint"));

		input.addEventListener("input", schedule);
		input.addEventListener("paste", function ()
		{
			// pasted over the whole text: a new config, so the loaded file's name goes
			if (input.selectionStart === 0 && input.selectionEnd === input.value.length)
			{
				fileName = "config_mp.cfg";
			}
		});
		var searchTimer = 0;
		searchBox.addEventListener("input", function ()
		{
			window.clearTimeout(searchTimer);
			searchTimer = window.setTimeout(renderResults, DEBOUNCE_MS);
		});
		searchBox.addEventListener("search", renderResults);

		summaryBox.addEventListener("click", function (event)
		{
			var chip = event.target.closest ? event.target.closest(".k2-chip") : null;
			if (chip !== null && !chip.disabled)
			{
				activeCategory = chip.getAttribute("data-category");
				renderSummary();
				renderResults();
			}
		});
		resultBox.addEventListener("click", function (event)
		{
			var button = event.target.closest ? event.target.closest(".k2-line") : null;
			if (button !== null)
			{
				showLine(Number(button.getAttribute("data-line")));
			}
		});

		var file = document.getElementById("k2-file");
		document.getElementById("k2-load").addEventListener("click", function () { file.click(); });
		file.addEventListener("change", function ()
		{
			var f = file.files && file.files[0];
			if (!f)
			{
				return;
			}
			var reader = new FileReader();
			reader.onload = function ()
			{
				fileName = f.name;
				input.value = String(reader.result);
				file.value = "";
				update();
				setHint("Loaded " + f.name + " — it stays in your browser.");
			};
			reader.onerror = function ()
			{
				file.value = "";
				setHint("Could not read " + f.name + ".", true);
			};
			reader.readAsText(f, "windows-1252");
		});
		document.getElementById("k2-example").addEventListener("click", function ()
		{
			input.value = EXAMPLE;
			fileName = "example.cfg";
			activeCategory = "";
			update();
		});
		document.getElementById("k2-clear").addEventListener("click", function ()
		{
			input.value = "";
			fileName = "config_mp.cfg";
			activeCategory = "";
			update();
			input.focus();
		});

		window.COD2_UI.copyButton(document.getElementById("k2-copy"), cleaned, function (text, isError) { setHint(text, isError); });
		document.getElementById("k2-download").addEventListener("click", download);

		update();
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
