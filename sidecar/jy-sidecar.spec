# -*- mode: python ; coding: utf-8 -*-
from PyInstaller.utils.hooks import collect_data_files
from PyInstaller.utils.hooks import collect_all

datas = [('C:/Users/admin/Downloads/工作流/jy-studio-app/sidecar/pipeline_scripts', 'pipeline_scripts'), ('C:/Users/admin/Downloads/工作流/jy-studio-app/sidecar/bundled_skills', 'bundled_skills')]
binaries = []
hiddenimports = ['av', 'PIL', 'PIL.Image', 'PIL.ImageDraw', 'PIL.ImageFont', 'imageio_ffmpeg', 'numpy', 'uuid', 'fractions', 'argparse', 'datetime', 'hashlib', 'shutil', 'subprocess', 'tempfile', 'urllib.parse', 'xml.etree.ElementTree', 'xml.dom.minidom', 'wave', 'csv', 'zipfile']
datas += collect_data_files('imageio_ffmpeg')
tmp_ret = collect_all('av')
datas += tmp_ret[0]; binaries += tmp_ret[1]; hiddenimports += tmp_ret[2]


a = Analysis(
    ['C:/Users/admin/Downloads/工作流/jy-studio-app/sidecar/jy_sidecar.py'],
    pathex=[],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name='jy-sidecar',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
