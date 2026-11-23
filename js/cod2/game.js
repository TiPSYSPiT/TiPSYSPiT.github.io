/*
 * CoD2 and its tabs (the format is described in js/shared/games.js).
 */
window.GAMES.push({
	id: "cod2",
	name: "CoD2",
	title: "CoD2 Tools",
	icon: "assets/cod2/icons/cod2.png",
	favicon: "assets/cod2/icons/cod2.png",
	// the tab bar: alphabetical by label (case-insensitive), FAQ last; the first opens for #cod2
	tabs: [
		{ id: "tab-cod2-chat", panel: "panel-cod2-chat", label: "chat generator", slug: "chat-generator",
			scripts: ["js/cod2/ui.js", "js/cod2/name-data.js", "js/cod2/text.js", "js/cod2/chatgen.js"] },
		{ id: "tab-cod2-config", panel: "panel-cod2-config", label: "config checker", slug: "config-checker",
			scripts: ["js/cod2/ui.js", "js/cod2/dvars-data.js", "js/cod2/name-data.js", "js/cod2/config-data.js", "js/cod2/configcheck.js"] },
		{ id: "tab-cod2-demos", panel: "panel-cod2-demos", label: "demo viewer", slug: "demos" },
		{ id: "tab-cod2-dvars", panel: "panel-cod2-dvars", label: "dvars", slug: "dvars",
			scripts: ["js/shared/dvar-table.js", "js/cod2/dvars-data.js", "js/cod2/dvars.js"] },
		{ id: "tab-cod2-maps", panel: "panel-cod2-maps", label: "maps", slug: "maps",
			scripts: ["js/cod2/rcon-data.js", "js/cod2/name-data.js", "js/cod2/maps-data.js", "js/cod2/maps.js", "js/cod2/grenades-data.js", "js/cod2/tactics-data.js", "js/cod2/tactics.js"] },
		{ id: "tab-cod2-name", panel: "panel-cod2-name", label: "name generator", slug: "name-generator",
			scripts: ["js/cod2/ui.js", "js/cod2/name-data.js", "js/cod2/text.js", "js/cod2/namegen.js"] },
		{ id: "tab-cod2-rcon", panel: "panel-cod2-rcon", label: "rcon", slug: "rcon",
			scripts: ["js/cod2/ui.js", "js/cod2/rcon-data.js", "js/cod2/rcon.js"] },
		{ id: "tab-cod2-server", panel: "panel-cod2-server", label: "server config", slug: "server-config",
			scripts: ["js/shared/decimal.js", "js/cod2/ui.js", "js/cod2/dvars-data.js", "js/cod2/rcon-data.js", "js/cod2/server-data.js", "js/cod2/serverconfig.js"] },
		{ id: "tab-cod2-faq", panel: "panel-cod2-faq", label: "FAQ", slug: "faq" }
	]
});
