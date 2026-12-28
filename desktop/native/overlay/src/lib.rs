//! Versioned IPC contract between KoalaChat Electron Main and the optional native
//! DirectX 11/12 & Vulkan Present-hook overlay helper (`\\.\pipe\koalachat-overlay-v1`).
//!
//! Keeping hook rendering out of the Electron process protects the main app and lets
//! users opt in explicitly per game (respecting anti-cheat policies).

pub const PROTOCOL_VERSION: u16 = 1;
pub const PIPE_NAME_WIN32: &str = r"\\.\pipe\koalachat-overlay-v1";
pub const MAX_FRAME_BYTES: usize = 64 * 1024;
pub const MAX_PARTICIPANTS: usize = 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Corner {
    TopLeft = 0,
    TopRight = 1,
    BottomLeft = 2,
    BottomRight = 3,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ParticipantFlags(pub u8);

impl ParticipantFlags {
    pub const SPEAKING: u8 = 1 << 0;
    pub const MUTED: u8 = 1 << 1;
    pub const DEAFENED: u8 = 1 << 2;
    pub const SELF_USER: u8 = 1 << 3;
    pub const KOALA_AVATAR: u8 = 1 << 4;

    pub fn is_speaking(self) -> bool { self.0 & Self::SPEAKING != 0 }
    pub fn is_muted(self) -> bool { self.0 & Self::MUTED != 0 }
    pub fn is_deafened(self) -> bool { self.0 & Self::DEAFENED != 0 }
    pub fn is_self(self) -> bool { self.0 & Self::SELF_USER != 0 }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OverlayParticipant {
    pub name: String,
    pub flags: ParticipantFlags,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OverlayFrame {
    pub sequence: u64,
    pub active: bool,
    pub corner: Corner,
    pub opacity_percent: u8,
    pub scale_percent: u8,
    pub speaking_only: bool,
    pub compact: bool,
    pub participants: Vec<OverlayParticipant>,
}

const MAGIC: &[u8; 4] = b"KCOV";

impl OverlayFrame {
    /// Encodes a frame into a compact, little-endian length-prefixed binary packet.
    /// Format: MAGIC(4) | VERSION(u16) | SEQ(u64) | HEADER(u8) | OPACITY(u8) | SCALE(u8)
    ///         | COUNT(u8) | [NAME_LEN(u8) | NAME(utf8) | FLAGS(u8)]*
    pub fn encode(&self) -> Result<Vec<u8>, &'static str> {
        if self.participants.len() > MAX_PARTICIPANTS {
            return Err("too many participants");
        }
        let mut out = Vec::with_capacity(64 + self.participants.len() * 32);
        out.extend_from_slice(MAGIC);
        out.extend_from_slice(&PROTOCOL_VERSION.to_le_bytes());
        out.extend_from_slice(&self.sequence.to_le_bytes());

        let header = (self.corner as u8 & 0x03)
            | (u8::from(self.active) << 2)
            | (u8::from(self.speaking_only) << 3)
            | (u8::from(self.compact) << 4);
        out.push(header);
        out.push(self.opacity_percent.clamp(30, 100));
        out.push(self.scale_percent.clamp(75, 150));
        out.push(self.participants.len() as u8);

        for person in &self.participants {
            let truncated = truncate_utf8(&person.name, 64);
            let bytes = truncated.as_bytes();
            out.push(bytes.len() as u8);
            out.extend_from_slice(bytes);
            out.push(person.flags.0);
        }

        if out.len() > MAX_FRAME_BYTES {
            return Err("frame exceeds maximum size");
        }
        Ok(out)
    }

    pub fn decode(input: &[u8]) -> Result<Self, &'static str> {
        if input.len() < 18 || input.len() > MAX_FRAME_BYTES {
            return Err("invalid frame length");
        }
        if &input[0..4] != MAGIC {
            return Err("invalid magic header");
        }
        let version = u16::from_le_bytes([input[4], input[5]]);
        if version != PROTOCOL_VERSION {
            return Err("unsupported protocol version");
        }
        let sequence = u64::from_le_bytes(input[6..14].try_into().unwrap());
        let header = input[14];
        if header & 0b1110_0000 != 0 {
            return Err("unknown header bits");
        }
        let corner = match header & 0x03 {
            0 => Corner::TopLeft,
            1 => Corner::TopRight,
            2 => Corner::BottomLeft,
            _ => Corner::BottomRight,
        };
        let active = (header & (1 << 2)) != 0;
        let speaking_only = (header & (1 << 3)) != 0;
        let compact = (header & (1 << 4)) != 0;
        let opacity_percent = input[15].clamp(30, 100);
        let scale_percent = input[16].clamp(75, 150);
        let count = input[17] as usize;
        if count > MAX_PARTICIPANTS {
            return Err("participant count out of bounds");
        }

        let mut cursor = 18;
        let mut participants = Vec::with_capacity(count);
        for _ in 0..count {
            if cursor >= input.len() {
                return Err("truncated participant name length");
            }
            let name_len = input[cursor] as usize;
            if name_len > 64 {
                return Err("participant name too long");
            }
            cursor += 1;
            if cursor + name_len + 1 > input.len() {
                return Err("truncated participant record");
            }
            let name = std::str::from_utf8(&input[cursor..cursor + name_len])
                .map_err(|_| "invalid utf-8 name")?
                .to_string();
            cursor += name_len;
            let raw_flags = input[cursor];
            if raw_flags & 0b1110_0000 != 0 {
                return Err("unknown participant flags");
            }
            let flags = ParticipantFlags(raw_flags);
            cursor += 1;
            participants.push(OverlayParticipant { name, flags });
        }
        if cursor != input.len() {
            return Err("trailing bytes in overlay frame");
        }

        Ok(Self {
            sequence,
            active,
            corner,
            opacity_percent,
            scale_percent,
            speaking_only,
            compact,
            participants,
        })
    }
}

fn truncate_utf8(input: &str, max_bytes: usize) -> &str {
    if input.len() <= max_bytes {
        return input;
    }
    let mut end = max_bytes;
    while end > 0 && !input.is_char_boundary(end) {
        end -= 1;
    }
    &input[..end]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_overlay_frame() {
        let frame = OverlayFrame {
            sequence: 42,
            active: true,
            corner: Corner::TopRight,
            opacity_percent: 85,
            scale_percent: 110,
            speaking_only: true,
            compact: false,
            participants: vec![
                OverlayParticipant {
                    name: "Alice".into(),
                    flags: ParticipantFlags(ParticipantFlags::SPEAKING | ParticipantFlags::SELF_USER),
                },
                OverlayParticipant {
                    name: "Bärbel 🐨".into(),
                    flags: ParticipantFlags(ParticipantFlags::MUTED),
                },
            ],
        };
        let encoded = frame.encode().expect("encode");
        let decoded = OverlayFrame::decode(&encoded).expect("decode");
        assert_eq!(frame, decoded);
    }

    #[test]
    fn rejects_corrupt_header_and_version() {
        assert!(OverlayFrame::decode(b"NOPE0123456789012345").is_err());
        let mut frame = OverlayFrame {
            sequence: 1,
            active: true,
            corner: Corner::TopLeft,
            opacity_percent: 90,
            scale_percent: 100,
            speaking_only: false,
            compact: false,
            participants: vec![],
        }
        .encode()
        .unwrap();
        frame[4] = 99;
        assert!(OverlayFrame::decode(&frame).is_err());
        // Trailing bytes rejected.
        let mut with_trailing = OverlayFrame {
            sequence: 2,
            active: true,
            corner: Corner::TopLeft,
            opacity_percent: 90,
            scale_percent: 100,
            speaking_only: false,
            compact: false,
            participants: vec![],
        }
        .encode()
        .unwrap();
        with_trailing.push(0x00);
        assert!(OverlayFrame::decode(&with_trailing).is_err());
    }
}
