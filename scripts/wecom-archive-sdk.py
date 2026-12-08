"""Small, local-only ctypes adapter for the official WeCom Finance C SDK.

One JSON command is read from stdin. Credentials never appear in argv or stdout.
Set OFFICEHUB_WECOM_ARCHIVE_SDK to the official libWeWorkFinanceSdk_C.so.
"""
import base64
import ctypes
import json
import os
import platform
import sys


def run(command):
    location = os.environ.get('OFFICEHUB_WECOM_ARCHIVE_SDK', '')
    if command['op'] == 'status':
        installed = bool(location and os.path.isfile(location))
        loaded = False
        error = None
        if installed:
            try:
                library = ctypes.CDLL(location)
                for symbol in ('NewSdk', 'Init', 'GetChatData', 'DecryptData', 'GetMediaData'):
                    getattr(library, symbol)
                loaded = True
            except (OSError, AttributeError) as exc:
                error = str(exc)[:200]
        return {'installed': installed, 'loaded': loaded, 'error': error, 'platform': platform.system(), 'arch': platform.machine()}
    if not location or not os.path.isfile(location):
        raise RuntimeError('未安装企业微信官方会话存档 SDK，请配置 OFFICEHUB_WECOM_ARCHIVE_SDK')
    lib = ctypes.CDLL(location)
    ptr = ctypes.c_void_p
    cstr = ctypes.c_char_p
    integer = ctypes.c_int
    lib.NewSdk.restype = ptr
    lib.Init.argtypes = [ptr, cstr, cstr]
    lib.Init.restype = integer
    lib.DestroySdk.argtypes = [ptr]
    lib.NewSlice.restype = ptr
    lib.FreeSlice.argtypes = [ptr]
    lib.GetContentFromSlice.argtypes = [ptr]
    lib.GetContentFromSlice.restype = ptr
    lib.GetSliceLen.argtypes = [ptr]
    lib.GetSliceLen.restype = integer
    lib.GetChatData.argtypes = [ptr, ctypes.c_ulonglong, integer, cstr, cstr, integer, ptr]
    lib.GetChatData.restype = integer
    lib.DecryptData.argtypes = [cstr, cstr, ptr]
    lib.DecryptData.restype = integer
    encode = lambda value: str(value or '').encode('utf-8')
    sdk = lib.NewSdk()
    if not sdk:
        raise RuntimeError('官方 SDK 初始化失败')
    try:
        code = lib.Init(sdk, encode(command.get('corpId')), encode(command.get('secret')))
        if code != 0:
            raise RuntimeError('官方 SDK Init 返回错误码 %d' % code)
        if command['op'] == 'test':
            return {'initialized': True}
        if command['op'] in ('chat', 'decrypt'):
            result = lib.NewSlice()
            try:
                if command['op'] == 'chat':
                    code = lib.GetChatData(sdk, int(command['seq']), min(1000, max(1, int(command.get('limit', 100)))),
                                           encode(command.get('proxy')), encode(command.get('password')), 20, result)
                else:
                    code = lib.DecryptData(encode(command['randomKey']), encode(command['encryptChatMsg']), result)
                if code != 0:
                    raise RuntimeError('官方 SDK %s 返回错误码 %d' % (command['op'], code))
                raw = ctypes.string_at(lib.GetContentFromSlice(result), lib.GetSliceLen(result))
                data = json.loads(raw.decode('utf-8'))
                if command['op'] == 'chat':
                    for row in data.get('chatdata', []):
                        row['seq'] = str(row['seq'])
                return data
            finally:
                lib.FreeSlice(result)
        if command['op'] == 'media':
            lib.NewMediaData.restype = ptr
            lib.FreeMediaData.argtypes = [ptr]
            lib.GetMediaData.argtypes = [ptr, cstr, cstr, cstr, cstr, integer, ptr]
            lib.GetMediaData.restype = integer
            lib.GetOutIndexBuf.argtypes = [ptr]
            lib.GetOutIndexBuf.restype = cstr
            lib.GetData.argtypes = [ptr]
            lib.GetData.restype = ptr
            lib.GetDataLen.argtypes = [ptr]
            lib.GetDataLen.restype = integer
            lib.IsMediaDataFinish.argtypes = [ptr]
            lib.IsMediaDataFinish.restype = integer
            media = lib.NewMediaData()
            chunks = []
            index = ''
            try:
                for _ in range(200):
                    code = lib.GetMediaData(sdk, encode(index), encode(command['sdkfileid']),
                                            encode(command.get('proxy')), encode(command.get('password')), 20, media)
                    if code != 0:
                        raise RuntimeError('官方 SDK GetMediaData 返回错误码 %d' % code)
                    size = lib.GetDataLen(media)
                    if size < 0 or sum(map(len, chunks)) + size > 100 * 1024 * 1024:
                        raise RuntimeError('媒体文件超过 100MB 限制')
                    chunks.append(ctypes.string_at(lib.GetData(media), size))
                    if lib.IsMediaDataFinish(media):
                        return {'data': base64.b64encode(b''.join(chunks)).decode('ascii')}
                    next_index = lib.GetOutIndexBuf(media).decode('utf-8')
                    if not next_index or next_index == index:
                        raise RuntimeError('媒体分片游标未推进')
                    index = next_index
                raise RuntimeError('媒体分片数量超过限制')
            finally:
                lib.FreeMediaData(media)
        raise RuntimeError('未知 SDK 操作')
    finally:
        lib.DestroySdk(sdk)


try:
    print(json.dumps({'ok': True, 'result': run(json.load(sys.stdin))}, ensure_ascii=False))
except Exception as exc:
    print(json.dumps({'ok': False, 'error': str(exc)[:300]}, ensure_ascii=False))
