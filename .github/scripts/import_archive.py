import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess


REPOSITORY = 'MorooCCCC/meadowsynth-v2'
API = f'repos/{REPOSITORY}'


def command(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def gh_api(method, path, data=None):
    args = ['gh', 'api', '--method', method, path]
    if data is not None:
        args += ['--input', '-']
    result = subprocess.run(args, input=json.dumps(data) if data is not None else None,
                            text=True, capture_output=True, check=True)
    return json.loads(result.stdout) if result.stdout.strip() else None


def generate_source(root):
    paths = [root / name for name in ['package.json', 'index.html', 'tsconfig.json', 'vite.config.ts', '.gitignore']]
    paths += sorted((root / 'src').rglob('*'))
    parts = ['# MeadowSynth V2 — Source bundle\n\n'
             'This file is a reading copy of the imported project source and configuration. '
             'Each section identifies its original repository path. Edit the original files when developing.\n\n'
             'Design documents and images are available separately in `docs/` and `public/`.\n']
    for path in paths:
        if not path.is_file():
            continue
        content = path.read_text(encoding='utf-8-sig')
        fence = '````'
        while fence in content:
            fence += '`'
        language = {'.ts': 'typescript', '.tsx': 'tsx', '.json': 'json', '.css': 'css', '.html': 'html'}.get(path.suffix, 'text')
        parts.append(f'\n## {path.relative_to(root).as_posix()}\n\n{fence}{language}\n{content.rstrip()}\n{fence}\n')
    (root / 'AI_SOURCE.md').write_text(''.join(parts), encoding='utf-8', newline='\n')


def main():
    temporary = Path(os.environ['RUNNER_TEMP']) / 'meadow-import'
    temporary.mkdir(parents=True, exist_ok=True)
    command('gh', 'release', 'download', 'archive-transfer', '--repo', REPOSITORY,
            '--pattern', 'archive.part*', '--pattern', 'archive.manifest.json', '--dir', str(temporary))
    manifest = json.loads((temporary / 'archive.manifest.json').read_text(encoding='utf-8'))
    archive = temporary / 'meadowsynth-v2-original.rar'
    with archive.open('wb') as output:
        for part in manifest['parts']:
            content = (temporary / part['name']).read_bytes()
            if len(content) != part['size'] or hashlib.sha256(content).hexdigest() != part['sha256']:
                raise RuntimeError('Archive part failed verification: ' + part['name'])
            output.write(content)
    with archive.open('rb') as source:
        digest = hashlib.file_digest(source, 'sha256').hexdigest()
    if archive.stat().st_size != manifest['size'] or digest != manifest['sha256']:
        raise RuntimeError('Original archive failed verification')
    print('Original archive verified:', digest, flush=True)
    extracted = temporary / 'extracted'
    extracted.mkdir()
    command('bsdtar', '-xf', str(archive), '-C', str(extracted),
            '--exclude', '*/node_modules', '--exclude', '*/node_modules/*',
            '--exclude', '*/dist', '--exclude', '*/dist/*', '--exclude', '*.tsbuildinfo')
    root = Path.cwd()
    shutil.copytree(extracted / 'meadowsynth-v2', root, dirs_exist_ok=True)
    generate_source(root)
    # Remove the two temporary import helpers from the final project tree.
    (root / '.github/workflows/import.yml').unlink()
    (root / '.github/scripts/import_archive.py').unlink()
    command('git', 'config', 'core.autocrlf', 'input')
    command('git', 'config', 'user.name', 'github-actions[bot]')
    command('git', 'config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com')
    command('git', 'add', '-A')
    tree = subprocess.check_output(['git', 'write-tree'], text=True).strip()
    if tree != manifest['tree']:
        command('git', 'status', '--short')
        raise RuntimeError(f'Imported tree mismatch: {tree} != {manifest["tree"]}')
    command('git', 'commit', '-m', 'Import verified MeadowSynth V2 source, assets and AI reading guide')
    command('git', 'push', 'origin', 'HEAD:main')
    print('Imported source tree verified:', tree, flush=True)
    release = gh_api('POST', API + '/releases', {
        'tag_name': 'archive-original', 'target_commitish': 'main', 'name': 'Original project archive',
        'body': 'Original user-provided RAR, unchanged. Includes dependencies and build output omitted from the source tree.\n\n'
                f'Original filename: `meadowsynth-v2(1).rar`\n\nSize: {manifest["size"]} bytes\n\nSHA-256: `{digest}`',
        'draft': True, 'prerelease': False,
    })
    command('gh', 'release', 'upload', 'archive-original', str(archive), '--repo', REPOSITORY, '--clobber')
    assets = gh_api('GET', API + f'/releases/{release["id"]}/assets')
    asset = next(asset for asset in assets if asset['name'] == archive.name)
    if asset['size'] != manifest['size'] or asset.get('digest') != 'sha256:' + digest:
        raise RuntimeError('Final GitHub asset failed verification')
    published = gh_api('PATCH', API + f'/releases/{release["id"]}', {'draft': False})
    gh_api('DELETE', API + f'/releases/{manifest["staging_release_id"]}')
    print('Published:', published['html_url'], flush=True)
    print('Download:', asset['browser_download_url'], flush=True)


if __name__ == '__main__':
    main()
