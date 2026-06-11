// Generates two synthetic "Game Settings" panel screenshots into samples/
// with known differences, for smoke-testing the field comparison pipeline.
// Run with: npx electron scripts/make-samples.mjs
import { app, BrowserWindow } from 'electron'
import { mkdir, writeFile } from 'fs/promises'

const dropdowns = ['Data Mod', 'Game Mode', 'Map Style', 'Location', 'Map Size', 'AI Difficulty',
  'Resources', 'Population', 'Game Speed', 'Reveal Map', 'Starting Age',
  'Ending Age', 'Treaty Length', 'Victory']
const checkboxes = ['Lock Teams', 'Team Together', 'Team Positions', 'Shared Exploration',
  'Lock Speed', 'Allow Cheats', 'Turbo Mode', 'Full Tech Tree',
  'Empire Wars Mode', 'Sudden Death Mode', 'Regicide Mode', 'Record Game']

const sameValues = {
  'Game Mode': 'Random Map', 'Map Style': 'Standard', 'Resources': 'Standard',
  'Game Speed': 'Normal', 'Reveal Map': 'Normal', 'Starting Age': 'Standard',
  'Ending Age': 'Standard', 'Treaty Length': '<None>'
}
const panels = {
  left: {
    values: dropdowns.map((d) => [d, {
      ...sameValues,
      'Data Mod': 'Definitive Set', 'Location': 'Budapest', 'Map Size': 'Giant',
      'AI Difficulty': 'Hard', 'Population': '300', 'Victory': 'Conquest'
    }[d]]),
    checks: checkboxes.map((c) => [c, ['Lock Teams', 'Team Together', 'Shared Exploration', 'Record Game'].includes(c)])
  },
  right: {
    values: dropdowns.map((d) => [d, {
      ...sameValues,
      'Data Mod': 'Default', 'Location': 'Coastal', 'Map Size': 'Tiny (2 player)',
      'AI Difficulty': 'Standard', 'Population': '200', 'Victory': 'Standard'
    }[d]]),
    checks: checkboxes.map((c) => [c, ['Lock Teams', 'Team Together', 'Lock Speed', 'Record Game'].includes(c)])
  }
}

function drawJS(cfg) {
  return `(() => {
    const cfg = ${JSON.stringify(cfg)};
    const c = document.createElement('canvas'); c.width = 520; c.height = 1000;
    const g = c.getContext('2d');
    g.fillStyle = 'rgb(196,168,140)'; g.fillRect(0, 0, 520, 1000);
    g.fillStyle = 'black'; g.font = 'bold 18px Arial'; g.fillText('Game Settings', 185, 30);
    let y = 70;
    for (const [name, value] of cfg.values) {
      g.font = 'bold 18px Arial'; g.fillStyle = 'black'; g.fillText(name + ':', 28, y);
      g.fillStyle = 'rgb(216,194,166)'; g.fillRect(215, y - 20, 278, 30);
      g.strokeStyle = 'rgb(90,60,30)'; g.lineWidth = 2; g.strokeRect(215, y - 20, 278, 30);
      g.fillStyle = 'black'; g.font = '18px Arial'; g.fillText(value, 224, y + 2);
      y += 44;
    }
    y += 14; let col = 0;
    for (const [name, checked] of cfg.checks) {
      const x = col < 6 ? 40 : 270; const rowY = y + (col % 6) * 36;
      g.fillStyle = 'rgb(216,194,166)'; g.fillRect(x, rowY, 22, 22);
      g.strokeStyle = 'rgb(90,60,30)'; g.lineWidth = 2; g.strokeRect(x, rowY, 22, 22);
      if (checked) {
        g.strokeStyle = 'black'; g.lineWidth = 3;
        g.beginPath();
        g.moveTo(x + 4, rowY + 4); g.lineTo(x + 18, rowY + 18);
        g.moveTo(x + 18, rowY + 4); g.lineTo(x + 4, rowY + 18);
        g.stroke();
      }
      g.fillStyle = 'black'; g.font = 'bold 18px Arial'; g.fillText(name, x + 30, rowY + 17);
      col++;
    }
    return c.toDataURL('image/png');
  })()`
}

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({ show: false })
    await win.loadURL('data:text/html,<html><body></body></html>')
    await mkdir('samples', { recursive: true })
    for (const [name, cfg] of Object.entries(panels)) {
      const dataUrl = await win.webContents.executeJavaScript(drawJS(cfg))
      await writeFile(`samples/${name}.png`, Buffer.from(dataUrl.split(',')[1], 'base64'))
      console.log(`wrote samples/${name}.png`)
    }
    app.exit(0)
  } catch (e) {
    console.error(e)
    app.exit(1)
  }
})
