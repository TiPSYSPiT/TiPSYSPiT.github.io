/*
 * Promod rcon reference.
 *
 * Sources:
 *   - promod_x-master/promod/modes.gsc: the promod_mode tokens, their defaults and the preset modes
 *   - help.fshost.me/games/cod4/mods/promodlive: extra examples
 *
 * Map and game mode lists are sorted by display name.
 */
(function ()
{
	"use strict";

	var el = window.UI.el;
	var copyText = window.UI.copyText;
	var setHint = function () {};

	var COPIED_RESET_MS = 1500;

	var GROUPS = [
		{
			title: "Authentication & server",
			items: [
				{ cmd: "/rcon login [password]", desc: "Logs you in as an administrator." },
				{ cmd: "/rcon logout", desc: "Forgets the rcon password again, on your side." },
				{ cmd: "/rcon host [ip:port]", desc: "Sends the rcon commands to that server, for one you are not connected to." },
				{ cmd: "/rcon status", desc: "Displays connected players, IDs, GUIDs, and IPs." },
				{ cmd: "/rcon say [message]", desc: "Sends a global text message to all active players." }
			]
		},
		{
			title: "Players",
			note: "The number is the player's num in /rcon status.",
			items: [
				{ cmd: "/rcon clientkick [number]", desc: "Kicks the player with that number." },
				{ cmd: "/rcon kick [name]", desc: "Kicks a player by name." },
				{ cmd: "/rcon tempBanClient [number]", desc: "Kicks the player and keeps them out for sv_kickBanTime seconds." },
				{ cmd: "/rcon banClient [number]", desc: "Kicks the player and bans them for good." }
			]
		},
		{
			title: "Promod modes",
			note: "The promod_mode dvar follows a specific syntax. The game accepts the bits " +
				"between underscores ( _ ) in any order, so match_mr12_knife and " +
				"knife_mr12_match are the same thing.",
			tokens: [
				{ name: "match", desc: "Standard match mode, may not be used with knockout mode. Round limit = mr#*2" },
				{ name: "knockout", desc: "Knockout match mode, may not be used with standard match mode. Score limit = mr#+1" },
				{ name: "mr#", desc: "Maxrounds, for example mr10, mr12 or mr15. Works only in Search & Destroy and Sabotage. Without it, match keeps the competitive settings (S&D: 20 rounds, sides switch after 10) and knockout plays MR12." },
				{ name: "ot#", desc: "Overtime length in Search & Destroy, for example ot3 (sets scr_sd_ot_roundlimit). Knockout uses ot3 when none is given." },
				{ name: "lan", desc: "LAN mode \u2014 g_antilag 0, PunkBuster messages turned off, may not be used with pb mode." },
				{ name: "pb", desc: "PunkBuster off allowed: with sv_punkbuster 0 the HUD shows \"PB: OFF\". May not be combined with lan." },
				{ name: "hc", desc: "Hardcore mode (disables some HUD elements and reduces health level to 30)." },
				{ name: "knife", desc: "Knife round \u2014 adds a knife round and an extra ready-up mode to Search & Destroy matches." },
				{ name: "1v1 / 2v2", desc: "Used for 1v1 and 2v2 matches, disables Demolitions and Sniper classes. Needs match or knockout too." },
				{ name: "#:#", desc: "Sets the match score in S&D using A:D format \u2014 useful in case of a restart, may not be used with knife mode." },
				{ name: "league", desc: "League mode: \"League\" on the HUD and a 10 second strat time in match and knockout." },
				{ name: "mm", desc: "Matchmaking rules; only works while the match_id dvar is set to a number other than 0." },
				{ name: "draw", desc: "Promod 2.91 only: no overtime, a tie at the round limit ends the match as a draw. May not be used with ot#." },
				{ name: "strat", desc: "Strategy mode for practicing. Only on its own, like the preset modes below." }
			],
			blocks: [
				{
					label: "Examples",
					items: [
						{ cmd: "/rcon promod_mode match_mr12", desc: "Standard match, 12 maxrounds." },
						{ cmd: "/rcon promod_mode knockout_mr12_knife", desc: "Knockout, 12 maxrounds, with knife round." },
						{ cmd: "/rcon promod_mode match_1v1_mr10", desc: "1v1 match, 10 maxrounds." },
						{ cmd: "/rcon promod_mode match_2v2_mr10", desc: "2v2 match, 10 maxrounds." },
						{ cmd: "/rcon promod_mode knockout_mr10_ot3", desc: "Knockout, 10 maxrounds, overtime 3." },
						{ cmd: "/rcon promod_mode strat", desc: "Strategy mode for practicing." }
					]
				},
				{
					label: "Preset modes",
					items: [
						{ cmd: "/rcon promod_mode comp_public", desc: "Competitive public, no grenades; the mode Promod falls back to." },
						{ cmd: "/rcon promod_mode comp_public_hc", desc: "Competitive public, hardcore." },
						{ cmd: "/rcon promod_mode custom_public", desc: "Public with the server's own rules (promod_ruleset/custom_public.gsc)." },
						{ cmd: "/rcon promod_mode comp_public_lan", desc: "The same presets with _lan at the end are their LAN versions (also comp_public_hc_lan, custom_public_lan)." }
					]
				}
			]
		},
		{
			title: "Game modes",
			note: "Change gametype: /rcon g_gametype [mode], then /rcon map_restart: the new gametype " +
				"only applies when the map loads again.",
			grid: [
				{ name: "Domination", cmd: "/rcon g_gametype dom" },
				{ name: "Free For All / Deathmatch", cmd: "/rcon g_gametype dm" },
				{ name: "Headquarters", cmd: "/rcon g_gametype koth" },
				{ name: "Sabotage", cmd: "/rcon g_gametype sab" },
				{ name: "Search & Destroy", cmd: "/rcon g_gametype sd" },
				{ name: "Team Deathmatch", cmd: "/rcon g_gametype war" }
			]
		},
		{
			title: "Match control",
			items: [
				{ cmd: "/rcon map_restart", desc: "Loads the current map again; everyone reconnects, and a new g_gametype applies." },
				{ cmd: "/rcon fast_restart", desc: "Restarts the game on the current map without loading it again; players stay connected." },
				{ cmd: "/rcon map_rotate", desc: "Goes on to the next map of sv_mapRotation." }
			]
		},
		{
			title: "Maps",
			note: "Change map: /rcon map [mapname] \u2014 switches the current map. Promod X asks for its " +
				"own mp_backlot_x instead of Backlot and warns on mp_backlot.",
			grid: [
				{ name: "Ambush", cmd: "/rcon map mp_convoy" },
				{ name: "Backlot", cmd: "/rcon map mp_backlot" },
				{ name: "Bloc", cmd: "/rcon map mp_bloc" },
				{ name: "Bog", cmd: "/rcon map mp_bog" },
				{ name: "Broadcast", cmd: "/rcon map mp_broadcast" },
				{ name: "Chinatown", cmd: "/rcon map mp_carentan" },
				{ name: "Countdown", cmd: "/rcon map mp_countdown" },
				{ name: "Crash", cmd: "/rcon map mp_crash" },
				{ name: "Creek", cmd: "/rcon map mp_creek" },
				{ name: "Crossfire", cmd: "/rcon map mp_crossfire" },
				{ name: "District", cmd: "/rcon map mp_citystreets" },
				{ name: "Downpour", cmd: "/rcon map mp_farm" },
				{ name: "Killhouse", cmd: "/rcon map mp_killhouse" },
				{ name: "Overgrown", cmd: "/rcon map mp_overgrown" },
				{ name: "Pipeline", cmd: "/rcon map mp_pipeline" },
				{ name: "Shipment", cmd: "/rcon map mp_shipment" },
				{ name: "Showdown", cmd: "/rcon map mp_showdown" },
				{ name: "Strike", cmd: "/rcon map mp_strike" },
				{ name: "Vacant", cmd: "/rcon map mp_vacant" },
				{ name: "Wet Work", cmd: "/rcon map mp_cargoship" },
				{ name: "Winter Crash", cmd: "/rcon map mp_crash_snow" }
			]
		}
	];

	var list = null;
	var hint = null;

	// The button confirms on itself, so feedback stays where the eye already is.
	function makeCopyButton(command)
	{
		var button = document.createElement("button");
		button.type = "button";
		button.className = "btn btn-sm rc-copy";
		button.textContent = "Copy";
		button.setAttribute("data-command", command);
		button.setAttribute("aria-label", "Copy " + command);
		return button;
	}

	function onCopyClick(event)
	{
		var button = event.target.closest ? event.target.closest(".rc-copy") : null;
		if (button === null)
		{
			return;
		}

		var command = button.getAttribute("data-command");

		copyText(command).then(function ()
		{
			window.clearTimeout(button.resetTimer);
			button.textContent = "Copied";
			button.classList.add("is-copied");

			button.resetTimer = window.setTimeout(function ()
			{
				button.textContent = "Copy";
				button.classList.remove("is-copied");
			}, COPIED_RESET_MS);
		}, function ()
		{
			setHint("Could not copy \u2014 select the command and copy manually.", true);
		});
	}

	/* ---------- rendering ---------- */

	function makeItem(item)
	{
		var row = el("div", "rc-item");
		var text = el("div", "rc-item-text");

		text.appendChild(el("code", "rc-code", item.cmd));
		if (item.desc)
		{
			text.appendChild(el("p", "rc-desc", item.desc));
		}

		row.appendChild(text);
		row.appendChild(makeCopyButton(item.cmd));
		return row;
	}

	function makeItems(items)
	{
		var box = el("div", "rc-items");
		for (var i = 0; i < items.length; i++)
		{
			box.appendChild(makeItem(items[i]));
		}
		return box;
	}

	function makeTokens(tokens)
	{
		var box = el("dl", "rc-tokens");

		for (var i = 0; i < tokens.length; i++)
		{
			box.appendChild(el("dt", null, tokens[i].name));
			box.appendChild(el("dd", null, tokens[i].desc));
		}

		return box;
	}

	// Uniform short entries (maps, game modes) read better as a grid.
	function makeGrid(entries)
	{
		var grid = el("div", "rc-grid");

		for (var i = 0; i < entries.length; i++)
		{
			var cell = el("div", "rc-cell");
			var text = el("div", "rc-item-text");

			text.appendChild(el("span", "rc-cell-name", entries[i].name));
			text.appendChild(el("code", "rc-code", entries[i].cmd));

			cell.appendChild(text);
			cell.appendChild(makeCopyButton(entries[i].cmd));
			grid.appendChild(cell);
		}

		return grid;
	}

	function makeGroup(group)
	{
		var section = el("section", "rc-group");

		section.appendChild(el("h2", "rc-title", group.title));

		if (group.note)
		{
			section.appendChild(el("p", "rc-note", group.note));
		}

		if (group.tokens)
		{
			section.appendChild(makeTokens(group.tokens));
		}

		if (group.items)
		{
			section.appendChild(makeItems(group.items));
		}

		if (group.blocks)
		{
			for (var i = 0; i < group.blocks.length; i++)
			{
				section.appendChild(el("h3", "rc-sub", group.blocks[i].label));
				section.appendChild(makeItems(group.blocks[i].items));
			}
		}

		if (group.grid)
		{
			section.appendChild(makeGrid(group.grid));
		}

		return section;
	}

	function init()
	{
		list = document.getElementById("rc-list");
		hint = document.getElementById("rc-hint");
		setHint = window.UI.hint(hint);

		if (list === null)
		{
			return;
		}

		for (var i = 0; i < GROUPS.length; i++)
		{
			list.appendChild(makeGroup(GROUPS[i]));
		}

		list.addEventListener("click", onCopyClick);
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
