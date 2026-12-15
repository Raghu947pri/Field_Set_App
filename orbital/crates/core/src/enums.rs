//! The [`text_enum!`](crate::text_enum) macro.

/// Declares a string-backed enumeration.
///
/// Every variant has a stable machine code (stored in the database, used in URLs
/// and JSON) and a human-readable label. The macro generates:
///
/// * the enum with `Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord`;
/// * `ALL`, `as_str()` and `label()`;
/// * `Display` (machine code) and `FromStr` (returns [`DomainError::Validation`]
///   for unknown codes);
/// * `serde` serialisation as the machine code.
///
/// ```
/// orbital_core::text_enum! {
///     /// Traffic light status.
///     pub enum Light {
///         /// Go.
///         Green => ("green", "Green"),
///         /// Stop.
///         Red => ("red", "Red"),
///     }
/// }
/// assert_eq!(Light::Green.as_str(), "green");
/// assert_eq!("red".parse::<Light>().unwrap(), Light::Red);
/// assert!("blue".parse::<Light>().is_err());
/// ```
///
/// [`DomainError::Validation`]: crate::DomainError::Validation
#[macro_export]
macro_rules! text_enum {
    (
        $(#[$meta:meta])*
        $vis:vis enum $name:ident {
            $(
                $(#[$vmeta:meta])*
                $variant:ident => ($code:literal, $label:literal)
            ),+ $(,)?
        }
    ) => {
        $(#[$meta])*
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
        $vis enum $name {
            $(
                $(#[$vmeta])*
                $variant
            ),+
        }

        impl $name {
            /// Every variant, in declaration order.
            pub const ALL: &'static [$name] = &[$($name::$variant),+];

            /// Stable machine code used in the database, URLs and the API.
            pub const fn as_str(self) -> &'static str {
                match self {
                    $($name::$variant => $code),+
                }
            }

            /// Human-readable label for user interfaces and reports.
            pub const fn label(self) -> &'static str {
                match self {
                    $($name::$variant => $label),+
                }
            }
        }

        impl ::core::fmt::Display for $name {
            fn fmt(&self, f: &mut ::core::fmt::Formatter<'_>) -> ::core::fmt::Result {
                f.write_str(self.as_str())
            }
        }

        impl ::core::str::FromStr for $name {
            type Err = $crate::DomainError;

            fn from_str(s: &str) -> ::core::result::Result<Self, Self::Err> {
                match s {
                    $($code => Ok($name::$variant),)+
                    other => Err($crate::DomainError::Validation(format!(
                        "unknown {} code '{}'",
                        stringify!($name),
                        other
                    ))),
                }
            }
        }

        impl ::core::convert::TryFrom<::std::string::String> for $name {
            type Error = $crate::DomainError;

            fn try_from(value: ::std::string::String) -> ::core::result::Result<Self, Self::Error> {
                value.parse()
            }
        }

        impl $crate::__private::serde::Serialize for $name {
            fn serialize<S>(&self, serializer: S) -> ::core::result::Result<S::Ok, S::Error>
            where
                S: $crate::__private::serde::Serializer,
            {
                serializer.serialize_str(self.as_str())
            }
        }

        impl<'de> $crate::__private::serde::Deserialize<'de> for $name {
            fn deserialize<D>(deserializer: D) -> ::core::result::Result<Self, D::Error>
            where
                D: $crate::__private::serde::Deserializer<'de>,
            {
                let code = <::std::string::String as $crate::__private::serde::Deserialize>::deserialize(
                    deserializer,
                )?;
                code.parse()
                    .map_err(<D::Error as $crate::__private::serde::de::Error>::custom)
            }
        }
    };
}

#[cfg(test)]
mod tests {
    crate::text_enum! {
        /// Test enumeration.
        pub enum Phase {
            /// First phase.
            Alpha => ("alpha", "Alpha phase"),
            /// Second phase.
            Beta => ("beta", "Beta phase"),
        }
    }

    #[test]
    fn codes_labels_and_parsing_round_trip() {
        for phase in Phase::ALL {
            assert_eq!(phase.as_str().parse::<Phase>().unwrap(), *phase);
        }
        assert_eq!(Phase::Beta.label(), "Beta phase");
        assert_eq!(Phase::Alpha.to_string(), "alpha");
        assert!("gamma".parse::<Phase>().is_err());
    }

    #[test]
    fn serde_uses_machine_codes() {
        let json = serde_json::to_string(&Phase::Beta).unwrap();
        assert_eq!(json, "\"beta\"");
        let back: Phase = serde_json::from_str("\"alpha\"").unwrap();
        assert_eq!(back, Phase::Alpha);
        assert!(serde_json::from_str::<Phase>("\"omega\"").is_err());
    }
}
