//! Whether a code is one of UCUM's units, by UCUM's grammar and its tables of prefixes and atoms
//! (`SOURCES.md` says where the tables were read).

/// The prefixes.
const PREFIXES: &str = "\
    Y Z E P T G M k h da d c m u n p f a z y Ki Mi Gi Ti";

/// The atoms a prefix may stand before: the base units and the metric units.
const METRIC: &str = "\
    m s g rad K C cd mol sr Hz N Pa J W A V F Ohm S Wb Cel T H lm lx Bq Gy Sv l L ar t bar u eV pc \
    [c] [h] [k] [eps_0] [mu_0] [e] [m_e] [m_p] [G] [g] [ly] gf Ky Gal dyn erg P Bi St Mx G Oe Gb sb \
    Lmb ph Ci R RAD REM cal_[15] cal_[20] cal_m cal_IT cal_th cal tex m[H2O] m[Hg] [UA] eq osm g% \
    kat U [iU] [IU] D Np B B[SPL] B[V] B[mV] B[uV] B[10.nV] B[W] B[kW] st mho [Torr] bit By Bd";

/// The atoms that take no prefix.
const NOT_METRIC: &str = "\
    10* 10^ [pi] % [ppth] [ppm] [ppb] [pptr] gon deg ' '' min h d a_t a_j a_g a wk mo_s mo_j mo_g mo \
    AU atm [lbf_av] [in_i] [ft_i] [yd_i] [mi_i] [fth_i] [nmi_i] [kn_i] [sin_i] [sft_i] [syd_i] \
    [cin_i] [cft_i] [cyd_i] [bf_i] [cr_i] [mil_i] [cml_i] [hd_i] [acr_ft] [acr_i] [ft_us] [yd_us] \
    [in_us] [rd_us] [ch_us] [lk_us] [rch_us] [rlk_us] [fth_us] [fur_us] [mi_us] [acr_us] [srd_us] \
    [smi_us] [sct] [twp] [mil_us] [in_br] [ft_br] [rd_br] [ch_br] [lk_br] [fth_br] [pc_br] [yd_br] \
    [mi_br] [nmi_br] [kn_br] [acr_br] [gal_us] [bbl_us] [qt_us] [pt_us] [gil_us] [foz_us] [fdr_us] \
    [min_us] [crd_us] [bu_us] [gal_wi] [pk_us] [dqt_us] [dpt_us] [tbs_us] [tsp_us] [cup_us] [foz_m] \
    [cup_m] [tsp_m] [tbs_m] [gal_br] [pk_br] [bu_br] [qt_br] [pt_br] [gil_br] [foz_br] [fdr_br] \
    [min_br] [gr] [lb_av] [oz_av] [dr_av] [scwt_av] [lcwt_av] [ston_av] [lton_av] [stone_av] \
    [pwt_tr] [oz_tr] [lb_tr] [sc_ap] [dr_ap] [oz_ap] [lb_ap] [oz_m] [lne] [pnt] [pca] [pnt_pr] \
    [pca_pr] [pied] [pouce] [ligne] [didot] [cicero] [degF] [degR] [degRe] [Cal] [Btu_39] [Btu_59] \
    [Btu_60] [Btu_m] [Btu_IT] [Btu_th] [Btu] [HP] [den] [in_i'H2O] [in_i'Hg] [PRU] [wood'U] [diop] \
    [p'diop] %[slope] [mesh_i] [Ch] [drp] [hnsf'U] [MET] [hp'_X] [hp'_C] [hp'_M] [hp'_Q] [hp_X] \
    [hp_C] [hp_M] [hp_Q] [kp_X] [kp_C] [kp_M] [kp_Q] [pH] [S] [HPF] [LPF] [arb'U] [USP'U] [GPL'U] \
    [MPL'U] [APL'U] [beth'U] [anti'Xa'U] [todd'U] [dye'U] [smgy'U] [bdsk'U] [ka'U] [knk'U] [mclg'U] \
    [tb'U] [CCID_50] [TCID_50] [EID_50] [PFU] [FFU] [CFU] [IR] [BAU] [AU] [Amb'a'1'U] [PNU] [Lf] \
    [D'ag'U] [FEU] [ELU] [EU] Ao b att [psi] circ sph [car_m] [car_Au] [smoot] [m/s2/Hz^(1/2)] [NTU] \
    [FNU] [Shore_A_scale] [Shore_D_scale] [Shore_OO_scale] bit_s";

/// A unit, with or without a prefix.
fn is_simple(symbol: &str) -> bool {
    let among = |codes: &str, code: &str| codes.split(' ').any(|one| one == code);
    among(NOT_METRIC, symbol)
        || among(METRIC, symbol)
        || PREFIXES.split(' ').any(|prefix| {
            symbol
                .strip_prefix(prefix)
                .is_some_and(|atom| among(METRIC, atom))
        })
}

/// A factor, or a unit with or without an exponent.
fn is_annotatable(symbol: &str) -> bool {
    let digit = |last: char| last.is_ascii_digit();
    let base = symbol.trim_end_matches(digit);
    if base.is_empty() || is_simple(symbol) {
        return !symbol.is_empty();
    }
    base.len() < symbol.len() && is_simple(base.strip_suffix(['+', '-']).unwrap_or(base))
}

/// Whether the code is a unit as UCUM writes one: terms joined by `.` and `/`, in parentheses or
/// not, each a factor, a unit or an annotation `{...}`.
pub(crate) fn is_ucum_unit(code: &str) -> bool {
    let bytes = code.as_bytes();
    if !bytes.iter().all(u8::is_ascii_graphic) {
        return false;
    }
    let mut at = usize::from(bytes.first() == Some(&b'/'));
    let mut open = 0usize;
    loop {
        while bytes.get(at) == Some(&b'(') {
            open += 1;
            at += 1;
        }
        let start = at;
        let mut bracketed = false;
        while let Some(byte) = bytes.get(at) {
            match byte {
                b'[' => bracketed = true,
                b']' => bracketed = false,
                b'.' | b'/' | b'(' | b')' | b'{' | b'}' if !bracketed => break,
                _ => {}
            }
            at += 1;
        }
        let symbol = &code[start..at];
        let annotated = bytes.get(at) == Some(&b'{');
        if annotated {
            let Some(length) = code[at + 1..].find(['{', '}']) else {
                return false;
            };
            at += length + 1;
            if bytes[at] != b'}' {
                return false;
            }
            at += 1;
        }
        if !(is_annotatable(symbol) || annotated && symbol.is_empty()) {
            return false;
        }
        while open > 0 && bytes.get(at) == Some(&b')') {
            open -= 1;
            at += 1;
        }
        match bytes.get(at) {
            Some(b'.' | b'/') => at += 1,
            None => return open == 0,
            Some(_) => return false,
        }
    }
}
