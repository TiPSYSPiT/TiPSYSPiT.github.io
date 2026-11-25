/*
 * CoD2 dvar reference: stock 1.3, CoD2x, zPAM and the CoD2rev server. The table itself is
 * js/shared/dvar-table.js; the data is window.COD2_DVARS from js/cod2/dvars-data.js.
 */
window.DvarTable({
	data: window.COD2_DVARS,
	panel: "panel-cod2-dvars",
	prefix: "d2",
	// "server" only labels a note under the default: the stock Linux dedicated server's own value
	sources: { stock: "stock", cod2x: "CoD2x", zpam: "zPAM", cod2rev: "CoD2rev server", server: "stock server" },
	defaultFrom: {
		"stock cfg": "Set by the game's default_mp.cfg; the engine does not register it",
		"zpam cfg": "Set by zPAM's default_mp.cfg",
		"cod2x cfg": "Set by CoD2x's config"
	},
	protections: {
		"Engine": { show: "cheat", label: "cheat protected", title: "Cheat flag (stock 1.3)" },
		"CoD2x": { show: "cheat", label: "cheat protected", title: "Cheat flag (CoD2x)" },
		"CoD2rev": { show: "cheat", label: "cheat protected", title: "Cheat flag (CoD2rev server)" },
		"CoD2x enforced": { show: "enforced", label: "CoD2x enforced", title: "CoD2x enforced" },
		"set by zPAM": { show: "tag", label: "set by zPAM", title: "Set by zPAM" },
		"Read-only": { show: "info", title: "Read-only", noConfig: true },
		"Read-only after start": { show: "info", title: "Read-only after start" },
		"Write-protected": { show: "info", title: "Write-protected", noConfig: true },
		"zPAM rules": { show: "info", title: "zPAM rules" },
		"Script": { show: "info", title: "Script / config only" }
	}
});
