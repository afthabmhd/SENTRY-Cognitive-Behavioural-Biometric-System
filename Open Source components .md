## Complete Open-Source Code List for Bio-Auth (Windows/Desktop)

Here's every relevant open-source project from our discussion, mapped to Bio-Auth components—**all Windows-compatible, mostly Python**. Prioritized for our **5 cognitive metrics** (SE, KDV, DFT, HHE, PAR).

### 1. **Input Capture (Mouse + Keyboard @ 100Hz)**
| Project | GitHub | Use Case | Metrics Supported |
|---------|--------|----------|------------------|
| **BioLogger** | `vmonaco/biologger` | System-wide logging to CSV | ALL 5 (trajectories + keystrokes) |
| **pynput** | `python-pynput/pynput` | Real-time Python hooks | ALL 5 (live daemon service) |

### 2. **Mouse Dynamics Profiling (SE, MDH, HHE)**
| Project | GitHub | Cognitive Metrics | Windows Notes |
|---------|--------|-------------------|---------------|
| **Balabit Mouse Challenge** | `balabit/Mouse-Dynamics-Challenge` | **SE** (curvature), speed histograms | Dataset + feature extractors |
| **AimNet-Mouse-Dynamics** | `templateprotection/AimNet-Mouse-Dynamics` | **SE**, direction embeddings | PyTorch, Windows CUDA |
| **Mouse-Dynamics-Analysis** | `subho406/Mouse-Dynamics-Analysis` | **SE**, **HHE** slope fitting | Jupyter notebooks |
| **Research_ITDR** | `rajeevsingla/Research_ITDR` | **SE**, movement direction | Production IAM prototype |

### 3. **Keystroke Dynamics (KDV, DFT)**
| Project | GitHub | Cognitive Metrics | Windows Notes |
|---------|--------|-------------------|---------------|
| **KeyStroke-Dynamics** | `rakshithca/KeyStroke-Dynamics` | **KDV**, **DFT** digrams | KNN models, enroll/verify |
| **User-Auth-keystroke-dynamics** | `nikhilagr/User-Authentication...` | **KDV** dwell variance | Simple Python classifier |
| **KeyStroGen** | Various forks on GitHub | **DFT** flight times | Digram timing focus |

### 4. **Cognitive Metric Implementations**
| Metric | Code Source | Implementation |
|--------|-------------|----------------|
| **Saccade Entropy (SE)** | Balabit tools + `scipy.stats.entropy` | `shannon_entropy(curvature_angles)` |
| **Key Dwell Variability (KDV)** | `rakshithca/KeyStroke-Dynamics` | `np.std(dwell_times)` |
| **Digram Flight Time (DFT)** | `rakshithca` + custom digram filter | `mean(key_down[i+1] - key_up[i])` |
| **Hick-Hyman (HHE b)** | Custom `scipy.stats.linregress` | `fit_slope(RT, log2(options))` |
| **Pause-to-Action (PAR)** | Custom `numpy` timing | `pauses_500ms / total_actions` |

### 5. **ML Backend + Frameworks**
| Project | GitHub | Use Case |
|---------|--------|----------|
| **OpenBR** | `biometrics/openbr` | Biometric framework base |
| **scikit-learn** | Official | KDE models for 5D profiles |
| **tinybio** | `NillionNetwork/tinybio` | Secure MPC authentication |

### 6. **Complete Prototypes (Fork These)**
| Project | GitHub | Readiness |
|---------|--------|-----------|
| **Research_ITDR** | `rajeevsingla/Research_ITDR` | ⭐ **BEST**: Production IAM with mouse+keyboard |
| **KeyStroke-Dynamics** | `rakshithca/KeyStroke-Dynamics` | Typing cognitive metrics ready |

