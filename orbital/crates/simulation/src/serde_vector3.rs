//! Serde helpers that (de)serialise `nalgebra::Vector3<f64>` as a plain `[x, y, z]` array.
//!
//! Use with `#[serde(with = "orbital_simulation::serde_vector3")]` on a `Vector3<f64>` field.
//! This keeps the JSON representation stable and independent of nalgebra's own serde format.

use nalgebra::Vector3;
use serde::{Deserialize, Deserializer, Serialize, Serializer};

/// Serialises a vector as `[x, y, z]`.
pub fn serialize<S: Serializer>(value: &Vector3<f64>, serializer: S) -> Result<S::Ok, S::Error> {
    [value.x, value.y, value.z].serialize(serializer)
}

/// Deserialises a vector from `[x, y, z]`.
pub fn deserialize<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Vector3<f64>, D::Error> {
    let [x, y, z] = <[f64; 3]>::deserialize(deserializer)?;
    Ok(Vector3::new(x, y, z))
}

#[cfg(test)]
mod tests {
    use nalgebra::Vector3;
    use serde::{Deserialize, Serialize};

    #[derive(Debug, PartialEq, Serialize, Deserialize)]
    struct Holder {
        #[serde(with = "crate::serde_vector3")]
        v: Vector3<f64>,
    }

    #[test]
    fn round_trips_through_json() {
        let holder = Holder {
            v: Vector3::new(1.0, -2.5, 3.25),
        };
        let json = serde_json::to_string(&holder).unwrap();
        assert_eq!(json, r#"{"v":[1.0,-2.5,3.25]}"#);
        let back: Holder = serde_json::from_str(&json).unwrap();
        assert_eq!(back, holder);
    }
}
