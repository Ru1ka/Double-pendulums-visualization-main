use js_sys::{Array};
use wasm_bindgen::prelude::*;

#[derive(Clone, Copy)]
struct PendulumState {
    theta1: f64,
    theta2: f64,
    omega1: f64,
    omega2: f64,
}

#[derive(Clone, Copy)]
struct PendulumDerivatives {
    dtheta1: f64,
    dtheta2: f64,
    domega1: f64,
    domega2: f64,
}

fn to_js_point(point: (f64, f64)) -> Array {
    let array = Array::new();
    array.push(&point.0.into());
    array.push(&point.1.into());
    array
}


#[wasm_bindgen]
pub struct DoublePendulum {
    m1: f64,
    m2: f64,
    l1: f64,
    l2: f64,
    g: f64,
    state: PendulumState,
    initial_state: PendulumState,
    trajectory: Vec<(f64, f64)>,
    max_trajectory_len: usize,
}

impl DoublePendulum {
    fn derivatives(&self, state: &PendulumState) -> PendulumDerivatives {
        let PendulumState {
            theta1,
            theta2,
            omega1,
            omega2,
        } = *state;

        let delta = theta1 - theta2;
        let sin_delta = delta.sin();
        let cos_delta = delta.cos();

        let denominator = 2.0 * self.m1 + self.m2 - self.m2 * (2.0 * delta).cos();
        let denom1 = self.l1 * denominator;
        let denom2 = self.l2 * denominator;

        let dtheta1 = omega1;
        let dtheta2 = omega2;

        let term1 = -self.g * (2.0 * self.m1 + self.m2) * theta1.sin();
        let term2 = -self.m2 * self.g * (theta1 - 2.0 * theta2).sin();
        let term3 = -2.0
            * sin_delta
            * self.m2
            * (omega2 * omega2 * self.l2 + omega1 * omega1 * self.l1 * cos_delta);
        let domega1 = (term1 + term2 + term3) / denom1;

        let term4 = 2.0
            * sin_delta
            * (omega1 * omega1 * self.l1 * (self.m1 + self.m2)
                + self.g * (self.m1 + self.m2) * theta1.cos()
                + omega2 * omega2 * self.l2 * self.m2 * cos_delta);
        let domega2 = term4 / denom2;

        PendulumDerivatives {
            dtheta1,
            dtheta2,
            domega1,
            domega2,
        }
    }

    fn rk4_step(&self, state: PendulumState, dt: f64) -> PendulumState {
        let k1 = self.derivatives(&state);
        let mid_state = PendulumState {
            theta1: state.theta1 + 0.5 * dt * k1.dtheta1,
            theta2: state.theta2 + 0.5 * dt * k1.dtheta2,
            omega1: state.omega1 + 0.5 * dt * k1.domega1,
            omega2: state.omega2 + 0.5 * dt * k1.domega2,
        };

        let k2 = self.derivatives(&mid_state);
        let mid_state = PendulumState {
            theta1: state.theta1 + 0.5 * dt * k2.dtheta1,
            theta2: state.theta2 + 0.5 * dt * k2.dtheta2,
            omega1: state.omega1 + 0.5 * dt * k2.domega1,
            omega2: state.omega2 + 0.5 * dt * k2.domega2,
        };

        let k3 = self.derivatives(&mid_state);
        let end_state = PendulumState {
            theta1: state.theta1 + dt * k3.dtheta1,
            theta2: state.theta2 + dt * k3.dtheta2,
            omega1: state.omega1 + dt * k3.domega1,
            omega2: state.omega2 + dt * k3.domega2,
        };

        let k4 = self.derivatives(&end_state);

        PendulumState {
            theta1: state.theta1
                + (dt / 6.0) * (k1.dtheta1 + 2.0 * k2.dtheta1 + 2.0 * k3.dtheta1 + k4.dtheta1),
            theta2: state.theta2
                + (dt / 6.0) * (k1.dtheta2 + 2.0 * k2.dtheta2 + 2.0 * k3.dtheta2 + k4.dtheta2),
            omega1: state.omega1
                + (dt / 6.0) * (k1.domega1 + 2.0 * k2.domega1 + 2.0 * k3.domega1 + k4.domega1),
            omega2: state.omega2
                + (dt / 6.0) * (k1.domega2 + 2.0 * k2.domega2 + 2.0 * k3.domega2 + k4.domega2),
        }
    }

    fn position_m1(state: &PendulumState, l1: f64) -> (f64, f64) {
        let x = l1 * state.theta1.sin();
        let y = l1 * state.theta1.cos();
        (x, y)
    }

    fn position_m2(state: &PendulumState, l1: f64, l2: f64) -> (f64, f64) {
        let (x1, y1) = Self::position_m1(state, l1);
        let x = x1 + l2 * state.theta2.sin();
        let y = y1 + l2 * state.theta2.cos();
        (x, y)
    }

    fn push_trajectory(&mut self) {
        let point = Self::position_m2(&self.state, self.l1, self.l2);
        self.trajectory.push(point);
        if self.trajectory.len() > self.max_trajectory_len {
            let remove = self.trajectory.len() - self.max_trajectory_len;
            self.trajectory.drain(0..remove);
        }
    }
}

#[wasm_bindgen]
impl DoublePendulum {
    #[wasm_bindgen(constructor)]
    pub fn new(
        m1: f64,
        m2: f64,
        l1: f64,
        l2: f64,
        g: f64,
        theta1: f64,
        theta2: f64,
        omega1: f64,
        omega2: f64,
    ) -> DoublePendulum {
        let state = PendulumState {
            theta1,
            theta2,
            omega1,
            omega2,
        };
        let mut pendulum = DoublePendulum {
            m1,
            m2,
            l1,
            l2,
            g,
            state,
            initial_state: state,
            trajectory: Vec::new(),
            max_trajectory_len: 5000,
        };
        pendulum.push_trajectory();
        pendulum
    }

    pub fn update_parameters(&mut self, m1: f64, m2: f64, l1: f64, l2: f64, g: f64) {
        self.m1 = m1;
        self.m2 = m2;
        self.l1 = l1;
        self.l2 = l2;
        self.g = g;
    }

    pub fn set_state(&mut self, theta1: f64, theta2: f64, omega1: f64, omega2: f64) {
        self.state = PendulumState {
            theta1,
            theta2,
            omega1,
            omega2,
        };
        self.initial_state = self.state;
        self.trajectory.clear();
        self.push_trajectory();
    }

    pub fn reset(&mut self) {
        self.state = self.initial_state;
        self.trajectory.clear();
        self.push_trajectory();
    }

    pub fn clear_trajectory(&mut self) {
        self.trajectory.clear();
        self.push_trajectory();
    }

    pub fn set_trajectory_limit(&mut self, limit: usize) {
        self.max_trajectory_len = limit.max(1);
        if self.trajectory.len() > self.max_trajectory_len {
            let remove = self.trajectory.len() - self.max_trajectory_len;
            self.trajectory.drain(0..remove);
        }
    }

    pub fn step(&mut self, dt: f64) {
        let next_state = self.rk4_step(self.state, dt);
        self.state = next_state;
        self.push_trajectory();
    }

    pub fn simulate(&mut self, dt: f64, steps: u32) -> Array {
        let frames = Array::new();
        for _ in 0..steps {
            self.step(dt);
            let (x1, y1) = Self::position_m1(&self.state, self.l1);
            let (x2, y2) = Self::position_m2(&self.state, self.l1, self.l2);
            let frame = Array::new();
            frame.push(&x1.into());
            frame.push(&y1.into());
            frame.push(&x2.into());
            frame.push(&y2.into());
            frames.push(&frame);
        }
        frames
    }

    pub fn m1_position(&self) -> Array {
        to_js_point(Self::position_m1(&self.state, self.l1))
    }

    pub fn m2_position(&self) -> Array {
        to_js_point(Self::position_m2(&self.state, self.l1, self.l2))
    }

    pub fn trajectory(&self) -> Array {
        let series = Array::new();
        for &point in &self.trajectory {
            series.push(&to_js_point(point));
        }
        series
    }

    pub fn current_state(&self) -> Array {
        let arr = Array::new();
        arr.push(&self.state.theta1.into());
        arr.push(&self.state.theta2.into());
        arr.push(&self.state.omega1.into());
        arr.push(&self.state.omega2.into());
        arr
    }


}

