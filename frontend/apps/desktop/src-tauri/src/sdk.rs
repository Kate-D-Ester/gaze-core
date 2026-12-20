use std::{
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};

#[derive(Default)]
struct Access {
    code: Option<String>,
    clients: Vec<std::sync::mpsc::SyncSender<String>>,
}
#[derive(Clone, Default)]
pub struct Hub(Arc<Mutex<Access>>);

impl Hub {
    pub fn enabled(&self) -> bool {
        self.0.lock().unwrap().code.is_some()
    }
    pub fn enable(&self) -> Result<String, String> {
        self.disable();
        let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let code = uuid::Uuid::new_v4().to_string();
        self.0.lock().unwrap().code = Some(code.clone());
        let token = format!("{port}:{code}");
        let hub = self.clone();
        thread::spawn(move || {
            while hub.0.lock().unwrap().code.as_ref() == Some(&code) {
                if let Ok((stream, _)) = listener.accept() {
                    hub.accept(stream, &code)
                }
                thread::sleep(Duration::from_millis(100));
            }
        });
        Ok(token)
    }
    fn accept(&self, mut stream: TcpStream, code: &str) {
        if stream
            .set_read_timeout(Some(Duration::from_secs(1)))
            .is_err()
            || stream
                .set_write_timeout(Some(Duration::from_millis(300)))
                .is_err()
        {
            return;
        }
        let mut supplied = [0; 37];
        if stream.read_exact(&mut supplied).is_err()
            || supplied[..36] != *code.as_bytes()
            || supplied[36] != b'\n'
        {
            return;
        }
        let mut access = self.0.lock().unwrap();
        if access.code.as_deref() != Some(code) || access.clients.len() >= 8 {
            return;
        }
        let (tx, rx) = std::sync::mpsc::sync_channel::<String>(1);
        access.clients.push(tx);
        drop(access);
        let hub = self.clone();
        let token = code.to_owned();
        thread::spawn(move || {
            if stream
                .write_all(b"{\"type\":\"ready\",\"version\":1}\n")
                .is_err()
            {
                return;
            }
            for line in rx {
                if hub.0.lock().unwrap().code.as_ref() != Some(&token)
                    || stream.write_all(line.as_bytes()).is_err()
                {
                    break;
                }
            }
        });
    }
    pub fn send(&self, data: &str) {
        self.0.lock().unwrap().clients.retain(|tx| {
            !matches!(
                tx.try_send(format!("{data}\n")),
                Err(std::sync::mpsc::TrySendError::Disconnected(_))
            )
        });
    }
    pub fn disable(&self) {
        *self.0.lock().unwrap() = Access::default();
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    #[test]
    fn local_only_with_revocation() {
        let hub = Hub::default();
        let key = hub.enable().unwrap();
        let (port, code) = key.split_once(':').unwrap();
        let connect = || TcpStream::connect(format!("127.0.0.1:{port}")).unwrap();
        let mut denied = connect();
        writeln!(denied, "{}", uuid::Uuid::new_v4()).unwrap();
        assert_eq!(denied.read(&mut [0]).unwrap_or(0), 0);
        let mut client = connect();
        client
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        writeln!(client, "{code}").unwrap();
        let mut lines = BufReader::new(client).lines();
        assert!(lines.next().unwrap().unwrap().contains("ready"));
        hub.send("sample");
        assert_eq!(lines.next().unwrap().unwrap(), "sample");
        hub.disable();
        assert!(lines.next().is_none());
    }
}
