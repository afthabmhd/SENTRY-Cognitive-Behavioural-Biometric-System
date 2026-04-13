```mermaid
graph TD
    User(["User"])
    
    subgraph DataCapture ["Data Capture"]
        direction LR
        Daemon(("Input Daemon")) --> CognitiveMapper(("Cognitive Mapper"))
    end
    
    subgraph Core ["Analysis & Response"]
        direction LR
        
        subgraph MLEngine ["ML Engine"]
            direction TB
            DB[("SQLite DB")] --> IsolationForest(("Isolation Forest"))
        end
        
        subgraph SecurityResponse ["Security Response"]
            direction TB
            Orchestrator(("Auth Orchestrator")) --> Dashboard(("Dashboard UI"))
        end
        
        IsolationForest -- "Z-Score" --> Orchestrator
    end

    User -- "Clicks/Keys" --> Daemon
    CognitiveMapper -- "5D Matrices" --> DB
    CognitiveMapper -- "Live 5D Stream" --> IsolationForest
    Dashboard -. "Visual Feedback" .-> User
```
