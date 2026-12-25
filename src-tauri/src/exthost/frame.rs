//! Direct Rust port of VS Code's `PersistentProtocol` 13-byte framing (`ipc.net.ts`),
//! matching `rokartur/rscode`'s `exthost/src/frame.rs`.
//!
//! Binary layout:
//! - byte `0`     : `FrameType` (`u8`)
//! - bytes `1..5` : `id` (`u32`, big-endian)
//! - bytes `5..9` : `ack` (`u32`, big-endian)
//! - bytes `9..13`: `payload_len` (`u32`, big-endian)
//! - bytes `13..` : raw payload bytes

use std::io;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

pub const FRAME_HEADER_LEN: usize = 13;
pub const MAX_FRAME_PAYLOAD_LEN: usize = 64 * 1024 * 1024; // 64 MiB safety cap

#[repr(u8)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FrameType {
    Uninitialized = 0,
    Regular = 1,
    Control = 2,
    Ack = 3,
    Disconnect = 5,
    ReplayRequest = 6,
    Pause = 7,
    Resume = 8,
    KeepAlive = 9,
}

impl FrameType {
    pub fn from_u8(v: u8) -> io::Result<Self> {
        match v {
            0 => Ok(Self::Uninitialized),
            1 => Ok(Self::Regular),
            2 => Ok(Self::Control),
            3 => Ok(Self::Ack),
            5 => Ok(Self::Disconnect),
            6 => Ok(Self::ReplayRequest),
            7 => Ok(Self::Pause),
            8 => Ok(Self::Resume),
            9 => Ok(Self::KeepAlive),
            other => Err(io::Error::new(
                io::ErrorKind::InvalidData,
                format!("Unknown exthost frame type: {other}"),
            )),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Frame {
    pub frame_type: FrameType,
    pub id: u32,
    pub ack: u32,
    pub payload: Vec<u8>,
}

impl Frame {
    pub fn regular(id: u32, ack: u32, payload: Vec<u8>) -> Self {
        Self {
            frame_type: FrameType::Regular,
            id,
            ack,
            payload,
        }
    }

    pub fn control(id: u32, ack: u32, payload: Vec<u8>) -> Self {
        Self {
            frame_type: FrameType::Control,
            id,
            ack,
            payload,
        }
    }

    pub fn ack(ack: u32) -> Self {
        Self {
            frame_type: FrameType::Ack,
            id: 0,
            ack,
            payload: Vec::new(),
        }
    }

    pub fn keep_alive(ack: u32) -> Self {
        Self {
            frame_type: FrameType::KeepAlive,
            id: 0,
            ack,
            payload: Vec::new(),
        }
    }

    pub fn disconnect(ack: u32) -> Self {
        Self {
            frame_type: FrameType::Disconnect,
            id: 0,
            ack,
            payload: Vec::new(),
        }
    }

    pub fn encode(&self) -> io::Result<Vec<u8>> {
        if self.payload.len() > MAX_FRAME_PAYLOAD_LEN {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Exthost frame payload exceeds 64 MiB cap",
            ));
        }
        let mut buf = Vec::with_capacity(FRAME_HEADER_LEN + self.payload.len());
        buf.push(self.frame_type as u8);
        buf.extend_from_slice(&self.id.to_be_bytes());
        buf.extend_from_slice(&self.ack.to_be_bytes());
        buf.extend_from_slice(&(self.payload.len() as u32).to_be_bytes());
        buf.extend_from_slice(&self.payload);
        Ok(buf)
    }

    pub fn decode_header(header: &[u8; FRAME_HEADER_LEN]) -> io::Result<(FrameType, u32, u32, usize)> {
        let frame_type = FrameType::from_u8(header[0])?;
        let id = u32::from_be_bytes([header[1], header[2], header[3], header[4]]);
        let ack = u32::from_be_bytes([header[5], header[6], header[7], header[8]]);
        let len = u32::from_be_bytes([header[9], header[10], header[11], header[12]]) as usize;
        if len > MAX_FRAME_PAYLOAD_LEN {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                format!("Exthost frame payload length {len} exceeds limit"),
            ));
        }
        Ok((frame_type, id, ack, len))
    }
}

pub async fn write_frame<W: AsyncWrite + Unpin>(writer: &mut W, frame: &Frame) -> io::Result<()> {
    let encoded = frame.encode()?;
    writer.write_all(&encoded).await?;
    writer.flush().await
}

pub async fn read_frame<R: AsyncRead + Unpin>(reader: &mut R) -> io::Result<Option<Frame>> {
    let mut header = [0u8; FRAME_HEADER_LEN];
    match reader.read_exact(&mut header).await {
        Ok(_) => {}
        Err(err) if err.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(err) => return Err(err),
    }
    let (frame_type, id, ack, len) = Frame::decode_header(&header)?;
    let mut payload = vec![0u8; len];
    if len > 0 {
        reader.read_exact(&mut payload).await?;
    }
    Ok(Some(Frame {
        frame_type,
        id,
        ack,
        payload,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_frame_header_and_payload() {
        let original = Frame::regular(42, 41, br#"{"hello":"rscode"}"#.to_vec());
        let bytes = original.encode().unwrap();
        assert_eq!(bytes.len(), FRAME_HEADER_LEN + original.payload.len());
        assert_eq!(bytes[0], FrameType::Regular as u8);
        let mut hdr = [0u8; FRAME_HEADER_LEN];
        hdr.copy_from_slice(&bytes[..FRAME_HEADER_LEN]);
        let (ft, id, ack, len) = Frame::decode_header(&hdr).unwrap();
        assert_eq!(ft, FrameType::Regular);
        assert_eq!(id, 42);
        assert_eq!(ack, 41);
        assert_eq!(len, original.payload.len());
        assert_eq!(&bytes[FRAME_HEADER_LEN..], original.payload.as_slice());
    }

    #[tokio::test]
    async fn async_read_write_multiple_frames() {
        let (mut a, mut b) = tokio::io::duplex(4096);
        let f1 = Frame::control(1, 0, b"init".to_vec());
        let f2 = Frame::regular(2, 1, vec![0xDE, 0xAD, 0xBE, 0xEF]);
        let f3 = Frame::keep_alive(2);
        write_frame(&mut a, &f1).await.unwrap();
        write_frame(&mut a, &f2).await.unwrap();
        write_frame(&mut a, &f3).await.unwrap();
        drop(a);

        assert_eq!(read_frame(&mut b).await.unwrap(), Some(f1));
        assert_eq!(read_frame(&mut b).await.unwrap(), Some(f2));
        assert_eq!(read_frame(&mut b).await.unwrap(), Some(f3));
        assert_eq!(read_frame(&mut b).await.unwrap(), None);
    }
}
