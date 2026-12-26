export function escapeHTML(str) {
	const div = document.createElement('div')
	div.append(document.createTextNode(str))
	return div.innerHTML
}
