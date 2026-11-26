"""Constant-velocity Kalman filter for motion estimation (state: cx, cy, vx, vy)."""
import numpy as np


class KalmanBox:
    """2-D constant velocity Kalman filter tracking a box center.

    State  x = [cx, cy, vx, vy]^T
    State transition (dt varies per frame -> velocity scaled):
        cx' = cx + vx*dt      cy' = cy + vy*dt      vx' = vx      vy' = vy
    Measurement z = [cx, cy]
    """

    def __init__(self, cx: float, cy: float, dt: float = 1.0):
        self.dt = max(dt, 1e-3)
        self.x = np.array([cx, cy, 0.0, 0.0], dtype=np.float64)
        self.P = np.diag([16.0, 16.0, 900.0, 900.0])          # position / velocity covariance
        self.F = np.eye(4)
        self.F[0, 2] = self.dt
        self.F[1, 3] = self.dt
        self.H = np.array([[1.0, 0, 0, 0], [0, 1.0, 0, 0]])   # measurement matrix
        self.Q = np.diag([2.0, 2.0, 40.0, 40.0])              # process noise
        self.R = np.diag([9.0, 9.0])                          # measurement noise
        self.innov = np.array([0.0, 0.0])                     # last innovation (gate distance)

    def predict(self, dt: float) -> tuple[float, float]:
        if dt > 0:
            self.dt = dt
            self.F[0, 2] = dt
            self.F[1, 3] = dt
        self.x = self.F @ self.x
        self.P = self.F @ self.P @ self.F.T + self.Q
        return float(self.x[0]), float(self.x[1])

    def update(self, cx: float, cy: float) -> None:
        z = np.array([cx, cy], dtype=np.float64)
        y = z - self.H @ self.x                               # innovation
        self.innov = y.copy()
        S = self.H @ self.P @ self.H.T + self.R
        K = self.P @ self.H.T @ np.linalg.inv(S)              # kalman gain
        self.x = self.x + K @ y
        self.P = (np.eye(4) - K @ self.H) @ self.P

    @property
    def velocity(self) -> tuple[float, float]:
        """Estimated velocity in px/s."""
        return float(self.x[2]), float(self.x[3])

    @property
    def gate_distance(self) -> float:
        """Euclidean norm of the last innovation (px)."""
        return float(np.linalg.norm(self.innov))
