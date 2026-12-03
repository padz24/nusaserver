const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { randomInt64, TelegramRpcError } = require('./mtproto/client');

const BIG_FILE_THRESHOLD = 10 * 1024 * 1024; // 10 MB
const MAX_PART_SIZE = 512 * 1024; // 512 KB (official Telegram max part size)

function chooseUploadPartSize(totalSize) {
  // Telegram requires part_size % 1024 === 0, 524288 % part_size === 0, and parts <= 4000 (<= 8000 for 4GB)
  const candidates = [64 * 1024, 128 * 1024, 256 * 1024, 512 * 1024];
  for (const size of candidates) {
    if (Math.ceil(totalSize / size) <= 3000) return size;
  }
  return MAX_PART_SIZE;
}

/**
 * Full MTProto Chunked File Uploader (supports up to 2GB / 4GB via upload.saveBigFilePart)
 * Spec: https://core.telegram.org/api/files#uploading-files
 */
async function uploadFile(client, fileInput, options = {}) {
  let buffer;
  let fileName = options.fileName || 'file.bin';
  let filePath = null;
  let totalSize = 0;

  if (typeof fileInput === 'string') {
    filePath = fileInput;
    const stat = fs.statSync(filePath);
    totalSize = stat.size;
    fileName = options.fileName || path.basename(filePath);
  } else if (Buffer.isBuffer(fileInput)) {
    buffer = fileInput;
    totalSize = buffer.length;
  } else if (fileInput && Buffer.isBuffer(fileInput.buffer)) {
    buffer = fileInput.buffer;
    totalSize = buffer.length;
    fileName = options.fileName || fileInput.fileName || fileName;
  } else {
    throw new Error('Input file harus berupa Buffer atau path file lokal.');
  }

  if (totalSize === 0) {
    throw new Error('File kosong (0 byte) tidak dapat diunggah ke Telegram.');
  }

  const isBig = totalSize > BIG_FILE_THRESHOLD;
  const partSize = options.partSize || chooseUploadPartSize(totalSize);
  const totalParts = Math.ceil(totalSize / partSize);
  const fileId = randomInt64();
  const concurrency = Math.max(1, Math.min(8, Number(options.concurrency || 4)));

  const md5 = isBig ? null : crypto.createHash('md5');
  const fd = filePath ? fs.openSync(filePath, 'r') : null;

  try {
    let nextPart = 0;
    let uploadedBytes = 0;

    // Precompute MD5 sequentially for small files (<= 10MB)
    if (!isBig) {
      if (buffer) {
        md5.update(buffer);
      } else {
        const tmp = Buffer.allocUnsafe(Math.min(totalSize, 256 * 1024));
        let offset = 0;
        while (offset < totalSize) {
          const read = fs.readSync(fd, tmp, 0, Math.min(tmp.length, totalSize - offset), offset);
          if (read <= 0) break;
          md5.update(tmp.subarray(0, read));
          offset += read;
        }
      }
    }

    const readPart = (partIndex) => {
      const start = partIndex * partSize;
      const len = Math.min(partSize, totalSize - start);
      if (buffer) {
        return buffer.subarray(start, start + len);
      }
      const chunk = Buffer.allocUnsafe(len);
      fs.readSync(fd, chunk, 0, len, start);
      return chunk;
    };

    const worker = async () => {
      while (true) {
        const currentPart = nextPart;
        if (currentPart >= totalParts) break;
        nextPart += 1;

        const bytes = readPart(currentPart);
        if (isBig) {
          await client.invoke('upload.saveBigFilePart', {
            file_id: fileId,
            file_part: currentPart,
            file_total_parts: totalParts,
            bytes,
          });
        } else {
          await client.invoke('upload.saveFilePart', {
            file_id: fileId,
            file_part: currentPart,
            bytes,
          });
        }

        uploadedBytes += bytes.length;
        if (typeof options.onProgress === 'function') {
          options.onProgress({
            uploadedBytes,
            totalBytes: totalSize,
            percent: Math.round((uploadedBytes / totalSize) * 100),
            part: currentPart + 1,
            totalParts,
          });
        }
      }
    };

    const workers = [];
    for (let w = 0; w < Math.min(concurrency, totalParts); w += 1) {
      workers.push(worker());
    }
    await Promise.all(workers);

    if (isBig) {
      return {
        _: 'inputFileBig',
        id: fileId,
        parts: totalParts,
        name: fileName,
      };
    }

    return {
      _: 'inputFile',
      id: fileId,
      parts: totalParts,
      name: fileName,
      md5_checksum: md5.digest('hex'),
    };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch (_) {
        // ignore
      }
    }
  }
}

function extractLocationFromMedia(mediaOrLocation, thumbSize = '') {
  if (!mediaOrLocation || typeof mediaOrLocation !== 'object') {
    throw new Error('Lokasi file atau objek media Telegram tidak valid.');
  }
  const t = mediaOrLocation._;
  if (
    t === 'inputDocumentFileLocation' ||
    t === 'inputPhotoFileLocation' ||
    t === 'inputFileLocation' ||
    t === 'inputPeerPhotoFileLocation' ||
    t === 'inputStickerSetThumb'
  ) {
    return { location: mediaOrLocation, dcId: null, size: null };
  }
  if (t === 'messageMediaDocument' && mediaOrLocation.document) {
    return extractLocationFromMedia(mediaOrLocation.document, thumbSize);
  }
  if (t === 'messageMediaPhoto' && mediaOrLocation.photo) {
    return extractLocationFromMedia(mediaOrLocation.photo, thumbSize);
  }
  if (t === 'document') {
    return {
      location: {
        _: 'inputDocumentFileLocation',
        id: mediaOrLocation.id,
        access_hash: mediaOrLocation.access_hash,
        file_reference: mediaOrLocation.file_reference || Buffer.alloc(0),
        thumb_size: thumbSize,
      },
      dcId: mediaOrLocation.dc_id || null,
      size: Number(mediaOrLocation.size || 0) || null,
    };
  }
  if (t === 'photo') {
    const sizes = mediaOrLocation.sizes || [];
    const chosenSize =
      thumbSize ||
      (sizes.length > 0 ? sizes[sizes.length - 1].type || '' : '');
    return {
      location: {
        _: 'inputPhotoFileLocation',
        id: mediaOrLocation.id,
        access_hash: mediaOrLocation.access_hash,
        file_reference: mediaOrLocation.file_reference || Buffer.alloc(0),
        thumb_size: chosenSize,
      },
      dcId: mediaOrLocation.dc_id || null,
      size: null,
    };
  }
  throw new Error(`Tipe objek file tidak didukung untuk unduhan: ${t || 'unknown'}`);
}

/**
 * Full MTProto Chunked File Downloader with automatic FILE_MIGRATE_X cross-DC support
 * Spec: https://core.telegram.org/api/files#downloading-files
 */
async function downloadFile(client, mediaOrLocation, options = {}) {
  const extracted = extractLocationFromMedia(mediaOrLocation, options.thumbSize || '');
  const location = extracted.location;
  let targetClient = client;

  if (options.dcId || (extracted.dcId && extracted.dcId !== client.dcId)) {
    const targetDc = Number(options.dcId || extracted.dcId);
    targetClient = await client.getExportedDcClient(targetDc);
  }

  const chunkSize = Number(options.chunkSize || 256 * 1024); // must be divisible by 4096 & divide 1MB
  const outputPath = options.outputPath || null;
  const writeStream = outputPath ? fs.createWriteStream(outputPath) : null;
  const chunks = [];
  let offset = 0n;
  let downloadedBytes = 0;
  let fileType = null;

  try {
    while (true) {
      let res;
      try {
        res = await targetClient.invoke('upload.getFile', {
          precise: true,
          cdn_supported: false,
          location,
          offset,
          limit: chunkSize,
        });
      } catch (err) {
        if (err instanceof TelegramRpcError && err.migrateType === 'FILE' && err.migrateDcId) {
          targetClient = await client.getExportedDcClient(err.migrateDcId);
          continue;
        }
        throw err;
      }

      if (res._ === 'upload.fileCdnRedirect') {
        const cdnClient = await client.getExportedDcClient(res.dc_id);
        const cdnRes = await cdnClient.invoke('upload.getCdnFile', {
          file_token: res.file_token,
          offset,
          limit: chunkSize,
        });
        if (cdnRes._ === 'upload.cdnFileReuploadNeeded') {
          await targetClient.invoke('upload.reuploadCdnFile', {
            file_token: res.file_token,
            request_token: cdnRes.request_token,
          });
          continue;
        }
        if (cdnRes._ === 'upload.cdnFile') {
          // Decrypt CDN chunk with AES-256-CTR (counter = iv + offset / 16)
          const iv = Buffer.from(res.encryption_iv);
          const blockOffset = Number(offset / 16n);
          const nextCounter = (iv.readUInt32BE(12) + blockOffset) >>> 0;
          iv.writeUInt32BE(nextCounter, 12);
          const decipher = crypto.createDecipheriv('aes-256-ctr', res.encryption_key, iv);
          const decryptedBytes = decipher.update(cdnRes.bytes);
          if (decryptedBytes.length > 0) {
            if (writeStream) writeStream.write(decryptedBytes);
            else chunks.push(decryptedBytes);
            downloadedBytes += decryptedBytes.length;
            offset += BigInt(decryptedBytes.length);
          }
          if (decryptedBytes.length < chunkSize) break;
          continue;
        }
      } else if (res._ === 'upload.file') {
        fileType = res.type?._ || fileType;
        const bytes = Buffer.isBuffer(res.bytes) ? res.bytes : Buffer.alloc(0);
        if (bytes.length > 0) {
          if (writeStream) {
            writeStream.write(bytes);
          } else {
            chunks.push(bytes);
          }
          downloadedBytes += bytes.length;
          offset += BigInt(bytes.length);
          if (typeof options.onProgress === 'function') {
            options.onProgress({
              downloadedBytes,
              totalBytes: extracted.size,
            });
          }
        }
        if (bytes.length < chunkSize) {
          break;
        }
      } else {
        throw new Error(`Respon upload.getFile tidak terduga: ${res?._ || 'unknown'}`);
      }
    }

    if (writeStream) {
      await new Promise((resolve, reject) => {
        writeStream.end(() => resolve());
        writeStream.on('error', reject);
      });
      return { outputPath, size: downloadedBytes, fileType };
    }

    return {
      buffer: Buffer.concat(chunks, downloadedBytes),
      size: downloadedBytes,
      fileType,
    };
  } catch (err) {
    if (writeStream) {
      try {
        writeStream.destroy();
      } catch (_) {
        // ignore
      }
    }
    throw err;
  }
}

module.exports = {
  BIG_FILE_THRESHOLD,
  MAX_PART_SIZE,
  chooseUploadPartSize,
  uploadFile,
  downloadFile,
  extractLocationFromMedia,
};
