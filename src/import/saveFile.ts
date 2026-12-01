// Download of a file kept on this device (import design §12.1): the browser saves a File under its
// own name, byte for byte, through an object URL on a hidden link. Nothing is sent anywhere.

/** Saves `file` under its name: an object URL on a hidden link whose `download` is the name, clicked, then revoked. */
export function saveFile(file: File): void {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.style.display = 'none'
  document.body.appendChild(link)
  try {
    link.click()
  } finally {
    link.remove()
    // Revoked after the click has been handed to the browser, which keeps its own reference.
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
}
