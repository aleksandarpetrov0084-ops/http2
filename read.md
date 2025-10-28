       Client
         │
         ▼
   ┌──────────────┐
   │ HTTP/2 Server│  <-- only one server handling streams
   └──────────────┘
         │
         │ IPC / messages
 ┌───────┼────────┬────────┐
 │       │        │        │
 ▼       ▼        ▼        ▼
Crypto  DB       Log      Other workers
(Child processes / forked)
