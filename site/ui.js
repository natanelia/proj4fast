for (const button of document.querySelectorAll('.copy')) {
  const original = button.textContent
  let timer
  button.onclick = async () => {
    const code = button.closest('.terminal, .command, .sample').querySelector('code')
    try {
      await navigator.clipboard.writeText(code.textContent)
      button.textContent = 'Copied!'
    } catch {
      const range = document.createRange()
      range.selectNodeContents(code)
      document.getSelection().removeAllRanges()
      document.getSelection().addRange(range)
      button.textContent = 'Selected'
    }
    clearTimeout(timer)
    timer = setTimeout(() => { button.textContent = original }, 1800)
  }
}

const buttons = document.querySelectorAll('[data-dir]')
for (const button of buttons) {
  button.onclick = () => {
    for (const other of buttons) other.setAttribute('aria-pressed', String(other === button))
    for (const row of document.querySelectorAll('[data-series]')) {
      row.hidden = row.dataset.series !== button.dataset.dir
    }
  }
}

const links = document.querySelectorAll('aside a')
if (links.length) {
  function highlight() {
    const current = [...links].reverse().find(link =>
      document.querySelector(link.hash).getBoundingClientRect().top <= 140) ?? links[0]
    for (const link of links) link.classList.toggle('current', link === current)
  }
  addEventListener('scroll', highlight, { passive: true })
  highlight()
}
