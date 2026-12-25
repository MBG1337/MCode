//! Cross-platform IPC hook transport mirroring `rokartur/rscode`'s `exthost/src/pipe.rs`.
//!
//! - On Windows: Named Pipe server (`\\.\pipe\mcode-exthost-<uuid>`) passed via `VSCODE_EXTHOST_IPC_HOOK`.
//! - On Unix: Unix Domain Socket (`/tmp/mcode-exthost-<uuid>.sock`) passed via `VSCODE_EXTHOST_IPC_HOOK`.

use std::io;
use tokio::io::{AsyncRead, AsyncWrite};

pub trait IpcStream: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> IpcStream for T {}

pub fn make_ipc_hook_path() -> String {
    let id = uuid::Uuid::new_v4().simple().to_string();
    #[cfg(windows)]
    {
        format!(r"\\.\pipe\mcode-exthost-{id}")
    }
    #[cfg(not(windows))]
    {
        format!("/tmp/mcode-exthost-{id}.sock")
    }
}

#[cfg(windows)]
pub struct IpcListener {
    pub path: String,
    server: tokio::net::windows::named_pipe::NamedPipeServer,
}

#[cfg(windows)]
impl IpcListener {
    pub fn bind(path: String) -> io::Result<Self> {
        use tokio::net::windows::named_pipe::ServerOptions;
        let server = ServerOptions::new()
            .first_pipe_instance(true)
            .reject_remote_clients(true)
            .in_buffer_size(256 * 1024)
            .out_buffer_size(256 * 1024)
            .create(&path)?;
        Ok(Self { path, server })
    }

    pub async fn accept(self) -> io::Result<Box<dyn IpcStream>> {
        self.server.connect().await?;
        Ok(Box::new(self.server))
    }
}

#[cfg(not(windows))]
pub struct IpcListener {
    pub path: String,
    listener: tokio::net::UnixListener,
}

#[cfg(not(windows))]
impl IpcListener {
    pub fn bind(path: String) -> io::Result<Self> {
        let _ = std::fs::remove_file(&path);
        let listener = tokio::net::UnixListener::bind(&path)?;
        Ok(Self { path, listener })
    }

    pub async fn accept(self) -> io::Result<Box<dyn IpcStream>> {
        let (stream, _) = self.listener.accept().await?;
        let _ = std::fs::remove_file(&self.path);
        Ok(Box::new(stream))
    }
}
