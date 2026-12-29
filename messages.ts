// The plugin's texts people read: its kind's and view's titles, its ticks' labels, and its buttons.
import { proactivePlugin } from "./plugin.ts";

export const messages = proactivePlugin.messages({
	en: {
		kindTitle: "Task",
		view: "Task",
		tickRead: "Read",
		tickWrite: "Edit",
		save: "Save",
		run: "Run now",
		prompt: "Prompt",
		session: "Session",
		interval: "Every (minutes, 0 = only Run)",
	},
	de: {
		kindTitle: "Aufgabe",
		view: "Aufgabe",
		tickRead: "Lesen",
		tickWrite: "Bearbeiten",
		save: "Speichern",
		run: "Jetzt ausführen",
		prompt: "Eingabe",
		session: "Sitzung",
		interval: "Alle (Minuten, 0 = nur Ausführen)",
	},
});
