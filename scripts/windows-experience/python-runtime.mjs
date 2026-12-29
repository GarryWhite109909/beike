import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const archive = 'python-3.13.17-embed-amd64.zip';
const digest = '9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38';

function extract(file, expected, dest) {
  if (createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== expected)
    throw Error('Python package integrity check failed: ' + path.basename(file));
  fs.mkdirSync(dest, { recursive: true });
  execFileSync('tar.exe', ['-xf', path.resolve(file), '-C', dest]);
}

// Build-time only. A cached build needs neither network access nor system Python.
export function bundlePython(app) {
  const zip = path.join('output', archive);
  if (!fs.existsSync(zip))
    execFileSync('curl.exe', [
      '-fsSL',
      '--retry',
      '2',
      'https://www.python.org/ftp/python/3.13.17/' + archive,
      '-o',
      zip,
    ]);
  const dest = path.join(app, 'python');
  extract(zip, digest, dest);
  const wheels = fs
    .readFileSync(new URL('./python-wheels.lock', import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(' '));
  const cache = path.resolve('output/beike-wheels');
  if (wheels.some(([name]) => !fs.existsSync(path.join(cache, name)))) {
    const requirements = wheels.map(([name, hash]) => {
      const [pkg, version] = name.split('-');
      return pkg + '==' + version + ' --hash=sha256:' + hash;
    });
    fs.mkdirSync(cache, { recursive: true });
    const lock = path.join(cache, 'requirements.txt');
    fs.writeFileSync(lock, requirements.join('\n'));
    execFileSync(
      process.env.BEIKE_PYTHON || 'python',
      [
        '-m',
        'pip',
        'download',
        '--no-deps',
        '--require-hashes',
        '--only-binary=:all:',
        '--platform',
        'win_amd64',
        '--python-version',
        '3.13',
        '--implementation',
        'cp',
        '--abi',
        'cp313',
        '--dest',
        cache,
        '-r',
        lock,
      ],
      { stdio: 'inherit' },
    );
  }
  for (const [name, hash] of wheels)
    extract(path.join(cache, name), hash, path.join(dest, 'packages'));
  fs.writeFileSync(path.join(dest, 'python313._pth'), 'python313.zip\n.\npackages\n');
  execFileSync(path.join(dest, 'python.exe'), [
    '-I',
    '-B',
    '-c',
    'import numpy, PIL.Image, pptx, docx, openpyxl, xlsxwriter, sqlite3, sympy, scipy, pandas, pypdf, reportlab; import matplotlib; matplotlib.use("Agg"); from matplotlib import pyplot; from scipy import integrate; x = sympy.Symbol("x"); assert sympy.diff(sympy.sin(x), x) == sympy.cos(x); assert abs(integrate.quad(lambda t: t, 0, 1)[0] - 0.5) < 1e-9; assert int(pandas.Series([1, 2]).sum()) == 3; assert numpy.dot([2],[3]) == 6',
  ]);
}
