import {readFileSync} from 'node:fs'
import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'
import {viteSingleFile} from 'vite-plugin-singlefile'

// Keep notices with the embedded JS, icons and fonts when the HTML is copied offline.
function notices() {
  const packages = ['react', 'react-dom', 'scheduler', 'lucide-react',
    '@fontsource-variable/inter', '@fontsource-variable/manrope']
  const content = packages.map(name => {
    const file = new URL('./node_modules/' + name + '/LICENSE', import.meta.url)
    return name + '\n' + readFileSync(file, 'utf8')
  }).join('\n')
  return {
    name: 'dependency-notices',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace('</body>', '<!--\n' + content.replaceAll('--', '- -') + '\n-->\n</body>')
    },
  }
}

export default defineConfig({base: './', plugins: [react(), viteSingleFile(), notices()]})
