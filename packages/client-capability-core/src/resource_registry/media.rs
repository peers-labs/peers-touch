use image::{ImageFormat, ImageReader, Limits};
use std::io::Cursor;

pub const MEDIA_PREVIEW_LIMIT: u64 = 20 * 1024 * 1024;

pub fn image_format(mime: &str) -> Option<ImageFormat> {
    match mime {
        "image/png" => Some(ImageFormat::Png),
        "image/jpeg" => Some(ImageFormat::Jpeg),
        "image/webp" => Some(ImageFormat::WebP),
        _ => None,
    }
}

pub fn is_preview_media(mime: &str) -> bool {
    image_format(mime).is_some() || mime == "audio/wav"
}

/// A MIME label is never sufficient to admit bytes to a media renderer.
pub fn validate_preview_media(bytes: &[u8], mime: &str) -> Result<(), String> {
    if bytes.is_empty() || bytes.len() as u64 > MEDIA_PREVIEW_LIMIT {
        return Err("CLIENT_TOOL_MEDIA_SIZE_INVALID".into());
    }
    if let Some(format) = image_format(mime) {
        if image::guess_format(bytes).ok() != Some(format) {
            return Err("CLIENT_TOOL_MEDIA_MIME_MISMATCH".into());
        }
        let dimensions = ImageReader::with_format(Cursor::new(bytes), format)
            .into_dimensions()
            .map_err(|_| "CLIENT_TOOL_MEDIA_IMAGE_INVALID")?;
        if dimensions.0 == 0
            || dimensions.1 == 0
            || u64::from(dimensions.0) * u64::from(dimensions.1) > 20_000_000
        {
            return Err("CLIENT_TOOL_MEDIA_DIMENSIONS_INVALID".into());
        }
        let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
        let mut limits = Limits::default();
        limits.max_image_width = Some(20_000_000);
        limits.max_image_height = Some(20_000_000);
        limits.max_alloc = Some(80 * 1024 * 1024);
        reader.limits(limits);
        reader
            .decode()
            .map_err(|_| "CLIENT_TOOL_MEDIA_IMAGE_INVALID")?;
        return Ok(());
    }
    if mime != "audio/wav" {
        return Err("CLIENT_TOOL_MEDIA_FORMAT_UNSUPPORTED".into());
    }
    validate_pcm_wave(bytes)
}

fn validate_pcm_wave(bytes: &[u8]) -> Result<(), String> {
    let invalid = || "CLIENT_TOOL_MEDIA_WAVE_INVALID".to_string();
    if bytes.len() < 44
        || &bytes[..4] != b"RIFF"
        || &bytes[8..12] != b"WAVE"
        || u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize + 8 != bytes.len()
    {
        return Err(invalid());
    }
    let mut offset = 12;
    let mut frame_size = None;
    let mut data_size = None;
    while offset < bytes.len() {
        let header = bytes.get(offset..offset + 8).ok_or_else(invalid)?;
        let size = u32::from_le_bytes(header[4..8].try_into().unwrap()) as usize;
        let start = offset + 8;
        let end = start.checked_add(size).ok_or_else(invalid)?;
        let chunk = bytes.get(start..end).ok_or_else(invalid)?;
        if &header[..4] == b"fmt " {
            if frame_size.is_some() || size < 16 {
                return Err(invalid());
            }
            let encoding = u16::from_le_bytes(chunk[..2].try_into().unwrap());
            let channels = u16::from_le_bytes(chunk[2..4].try_into().unwrap());
            let rate = u32::from_le_bytes(chunk[4..8].try_into().unwrap());
            let byte_rate = u32::from_le_bytes(chunk[8..12].try_into().unwrap());
            let block = u16::from_le_bytes(chunk[12..14].try_into().unwrap());
            let bits = u16::from_le_bytes(chunk[14..16].try_into().unwrap());
            if encoding != 1
                || !(1..=2).contains(&channels)
                || !(8_000..=192_000).contains(&rate)
                || ![8, 16, 24, 32].contains(&bits)
                || block != channels * (bits / 8)
                || byte_rate != rate * u32::from(block)
            {
                return Err(invalid());
            }
            frame_size = Some(block as usize);
        } else if &header[..4] == b"data" {
            if data_size.is_some() || size == 0 {
                return Err(invalid());
            }
            data_size = Some(size);
        }
        offset = end.checked_add(size % 2).ok_or_else(invalid)?;
    }
    if offset != bytes.len()
        || !frame_size
            .zip(data_size)
            .is_some_and(|(frame, size)| size % frame == 0)
    {
        return Err(invalid());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn actual_images_require_matching_format_and_complete_decode() {
        for (format, mime) in [
            (ImageFormat::Png, "image/png"),
            (ImageFormat::Jpeg, "image/jpeg"),
            (ImageFormat::WebP, "image/webp"),
        ] {
            let image = image::DynamicImage::new_rgb8(2, 2);
            let mut encoded = Cursor::new(Vec::new());
            image.write_to(&mut encoded, format).unwrap();
            let bytes = encoded.into_inner();
            validate_preview_media(&bytes, mime).unwrap();
            let wrong = if mime == "image/png" {
                "image/jpeg"
            } else {
                "image/png"
            };
            assert!(validate_preview_media(&bytes, wrong).is_err());
            assert!(validate_preview_media(&bytes[..bytes.len() / 2], mime).is_err());
        }
        assert!(validate_preview_media(b"not an image", "image/png").is_err());
    }

    #[test]
    fn wave_validates_original_pcm_chunks_instead_of_a_mime_label() {
        let mut bytes = b"RIFF".to_vec();
        bytes.extend(40u32.to_le_bytes());
        bytes.extend(b"WAVEfmt ");
        bytes.extend(16u32.to_le_bytes());
        bytes.extend(1u16.to_le_bytes());
        bytes.extend(1u16.to_le_bytes());
        bytes.extend(8_000u32.to_le_bytes());
        bytes.extend(16_000u32.to_le_bytes());
        bytes.extend(2u16.to_le_bytes());
        bytes.extend(16u16.to_le_bytes());
        bytes.extend(b"data");
        bytes.extend(4u32.to_le_bytes());
        bytes.extend([0, 0, 1, 0]);
        validate_preview_media(&bytes, "audio/wav").unwrap();
        assert!(validate_preview_media(&bytes[..47], "audio/wav").is_err());
        bytes[22] = 0;
        assert!(validate_preview_media(&bytes, "audio/wav").is_err());
    }
}
