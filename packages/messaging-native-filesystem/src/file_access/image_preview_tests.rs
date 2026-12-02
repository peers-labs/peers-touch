use super::*;
use image::{DynamicImage, ImageFormat, Rgb, RgbImage};
use sha2::{Digest, Sha256};
use std::io::Cursor;
use std::sync::mpsc;

struct ImageFixture(PathBuf);

impl ImageFixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("pt-image-access-{}", Ulid::new()));
        fs::create_dir_all(&root).unwrap();
        Self(root)
    }

    fn grant(&self, access: &AttachmentFileAccess, id: &str) -> String {
        let image = DynamicImage::ImageRgb8(RgbImage::from_pixel(40, 20, Rgb([32, 164, 151])));
        let mut output = Cursor::new(Vec::new());
        image.write_to(&mut output, ImageFormat::Png).unwrap();
        let bytes = output.into_inner();
        let path = self.0.join(id);
        fs::write(&path, &bytes).unwrap();
        access.grant(
            "window", id, &self.0, &path, "image.png", "image/png",
            bytes.len() as u64, &Sha256::digest(&bytes),
        ).unwrap()
    }
}

impl Drop for ImageFixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn authorized_image_reads_wait_for_the_decoder_and_preserve_pixels() {
    let fixture = ImageFixture::new();
    let access = AttachmentFileAccess::default();
    let handles = [fixture.grant(&access, "first"), fixture.grant(&access, "second")];
    let decoder = access.image_preview.lock().unwrap();
    let (started_tx, started_rx) = mpsc::channel();
    let (result_tx, result_rx) = mpsc::channel();
    std::thread::scope(|threads| {
        for handle in handles {
            let access = &access;
            let started_tx = started_tx.clone();
            let result_tx = result_tx.clone();
            threads.spawn(move || {
                started_tx.send(()).unwrap();
                result_tx.send(access.read_image_preview("window", &handle, false)).unwrap();
            });
        }
        for _ in 0..2 { started_rx.recv().unwrap(); }
        let early = result_rx.recv_timeout(Duration::from_millis(100));
        drop(decoder);
        assert!(matches!(early, Err(mpsc::RecvTimeoutError::Timeout)),
                "a busy decoder must not reject an authorized image request");
        for _ in 0..2 {
            let asset = result_rx.recv_timeout(Duration::from_secs(5)).unwrap().unwrap();
            assert_eq!(asset.mime_type, "image/png");
            let image = image::load_from_memory(&asset.bytes).unwrap().to_rgb8();
            assert_eq!(image.dimensions(), (40, 20));
            assert_eq!(image.get_pixel(20, 10).0, [32, 164, 151]);
        }
    });
}

#[test]
fn waiting_image_reads_revalidate_release_and_scope_revocation() {
    for revoke_scope in [false, true] {
        let fixture = ImageFixture::new();
        let access = AttachmentFileAccess::default();
        let handle = fixture.grant(&access, "queued");
        let decoder = access.image_preview.lock().unwrap();
        let (started_tx, started_rx) = mpsc::channel();
        let (result_tx, result_rx) = mpsc::channel();
        std::thread::scope(|threads| {
            let access = &access;
            let queued_handle = &handle;
            threads.spawn(move || {
                started_tx.send(()).unwrap();
                result_tx.send(access.read_image_preview("window", queued_handle, false)).unwrap();
            });
            started_rx.recv().unwrap();
            let early = result_rx.recv_timeout(Duration::from_millis(100));
            if revoke_scope { access.revoke_all(); } else { access.release("window", &handle); }
            drop(decoder);
            assert!(matches!(early, Err(mpsc::RecvTimeoutError::Timeout)));
            assert_eq!(result_rx.recv_timeout(Duration::from_secs(5)).unwrap().err().unwrap(),
                       "FILE_ACCESS_STALE");
        });
    }
}
