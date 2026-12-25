/**
 * Asks for files with the system's own dialog. Call it straight from the click.
 *
 * The input exists only for that long. One kept in the page is one more file
 * field for whoever looks for the visible one: assistive technology, and tests.
 */
export function pickFiles(accept: string, onPicked: (files: File[]) => void): void {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = accept
  input.multiple = true
  input.onchange = () => onPicked([...(input.files ?? [])])
  input.click()
}
