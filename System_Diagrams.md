# SENTRY: System Architecture & Data Flow Diagrams

## Level 0 DFD (Context Diagram)
The highest level view showing SENTRY interacting with the external human user.

```mermaid
graph LR
    User(["User"])
    SENTRY[["SENTRY System"]]
    
    User -- "Mouse/KB Input" --> SENTRY
    SENTRY -- "Auth Status" --> User
    SENTRY -- "Lock Command" --> User
```

---

## Level 1 DFD (Major Subsystems)
Decomposition of the main SENTRY system into core processing modules.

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

---

## Level 2 DFD (Cognitive Mapper Expansion)
A detailed breakdown of how the raw events are decoupled and translated into specific cognitive metrics.

```mermaid
graph TD
    RawBuffer[["Raw Event Buffer"]]
    
    subgraph KeyboardPipeline ["Keyboard Pipeline"]
        KeyboardCheck{"KB Active?"}
        SpeedCalc(("Typing Speed"))
        ErrorCalc(("Backspace Rate"))
    end
    
    subgraph MousePipeline ["Mouse Pipeline"]
        MouseCheck{"Mouse Active?"}
        MovementCalc(("Mouse Movement"))
        JerkCalc(("Erratic Mouse"))
        ScrollCalc(("Scroll Speed"))
    end
    
    Combine(("Vector Compiler"))
    Output[["5D Vector"]]

    RawBuffer -- "Keys" --> KeyboardCheck
    KeyboardCheck -- "Yes" --> SpeedCalc
    KeyboardCheck -- "Yes" --> ErrorCalc

    RawBuffer -- "Coords" --> MouseCheck
    MouseCheck -- "Yes" --> MovementCalc
    MouseCheck -- "Yes" --> JerkCalc
    MouseCheck -- "Yes" --> ScrollCalc

    SpeedCalc --> Combine
    ErrorCalc --> Combine
    MovementCalc --> Combine
    JerkCalc --> Combine
    ScrollCalc --> Combine
    
    Combine --> Output
```

---

## Use Case Diagram
Interaction paths for administrators and physical users.

```mermaid
graph LR
    Legitimate(["Legitimate User"])
    Admin(["System Admin"])
    Imposter(["Imposter"])
    
    subgraph SENTRY ["SENTRY System"]
        UC1(["Behavior Auth"])
        UC2(["Train AI"])
        UC3(["Load Telemetry"])
        UC4(["System Lock"])
        UC5(["View Dashboard"])
    end
    
    Legitimate --> UC1
    Legitimate --> UC2
    Legitimate --> UC5
    
    Admin --> UC3
    Admin --> UC5
    
    Imposter --> UC1
    UC1 -. "includes" .-> UC4
```
*(Note for Markdown rendering: standard Mermaid usecaseDiagram syntax does not natively render distinct stick figures without custom HTML blocks. The actors represent the human physical entities interacting with the system flow.)*
