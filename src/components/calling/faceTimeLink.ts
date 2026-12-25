// Match the AirMessage Server link check before opening or sharing a call URL.
export function isFaceTimeLink(value: string): boolean {
	try {
		const link = new URL(value);
		return link.protocol === "https:" && link.host === "facetime.apple.com" && !link.username && !link.password;
	} catch {
		return false;
	}
}
