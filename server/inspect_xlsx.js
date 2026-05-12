import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import ExcelJS from 'exceljs';

const SUMMARY_FILE = resolve(process.cwd(), '../a_rawdata/summary.xlsx');
console.log('File exists:', existsSync(SUMMARY_FILE));
if (!existsSync(SUMMARY_FILE)) {
  process.exit(1);
}
const buffer = readFileSync(SUMMARY_FILE);
const workbook = new ExcelJS.Workbook();
await workbook.xlsx.load(buffer);
console.log('Sheet names:', workbook.worksheets.map(s => s.name));
const sheet = workbook.getWorksheet('data_viz_unit');
if (!sheet) {
  console.log('data_viz_unit sheet NOT FOUND');
  process.exit(1);
}
console.log('Sheet dimensions:', sheet.dimensions);
console.log('Column count:', sheet.columnCount);
console.log('\nFirst 10 rows:');
let count = 0;
sheet.eachRow({ includeEmpty: false }, (row, rowNum) => {
  if (count++ >= 10) return;
  const vals = [];
  for (let c = 1; c <= sheet.columnCount; c++) {
    let v = row.getCell(c).value;
    if (v && typeof v === 'object') {
      if ('result' in v) v = v.result;
      else if ('richText' in v) v = v.richText.map(r => r.text).join('');
      else if ('text' in v) v = v.text;
    }
    vals.push(v);
  }
  console.log(\`Row \${rowNum}:\`, JSON.stringify(vals));
});
