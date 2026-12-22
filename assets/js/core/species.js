window.PV_SPECIES_DB = {
 "metadata": {
  "title": "Malaysia Tree Species Database for NBS (Roadside Planting List)",
  "version": "2.0",
  "base_data": "wood_density.txt — curated species list with wood density (Zanne et al. 2015 dataset)",
  "sources": [
   "Species list & wood density: wood_density.txt (local planting list, wood density values from Zanne et al. (2015) Global wood density database)",
   "Biomass allometry: Chave, J., et al. (2014). Improved allometric models to estimate aboveground biomass of tropical trees. Global Change Biology 20:3177-3190",
   "Carbon fraction: IPCC (2006/2019) Guidelines — default carbon fraction of biomass = 0.47"
  ],
  "last_updated": "2026-08-20"
 },
 "species": [
  {
   "scientific_name": "Alstonia angustiloba",
   "common_name": "Pulai",
   "size_class": "Large",
   "road_distance_m": "6-8",
   "wood_density_g_cm3": 0.38
  },
  {
   "scientific_name": "Delonix regia",
   "common_name": "Semarak Api",
   "size_class": "Large",
   "road_distance_m": "6-10",
   "wood_density_g_cm3": 0.45
  },
  {
   "scientific_name": "Syzygium grande",
   "common_name": "Jambu Laut",
   "size_class": "Large",
   "road_distance_m": "6-10",
   "wood_density_g_cm3": 0.7
  },
  {
   "scientific_name": "Khaya senegalensis",
   "common_name": "Khaya",
   "size_class": "Large",
   "road_distance_m": "6-12",
   "wood_density_g_cm3": 0.65
  },
  {
   "scientific_name": "Millettia atropurpurea",
   "common_name": "Tulang Daing",
   "size_class": "Large",
   "road_distance_m": "6-10",
   "wood_density_g_cm3": 0.7
  },
  {
   "scientific_name": "Samanea saman",
   "common_name": "Hujan-hujan",
   "size_class": "Large",
   "road_distance_m": "6-18",
   "wood_density_g_cm3": 0.45
  },
  {
   "scientific_name": "Swietenia macrophylla",
   "common_name": "Mahagoni",
   "size_class": "Large",
   "road_distance_m": "6-12",
   "wood_density_g_cm3": 0.55
  },
  {
   "scientific_name": "Tabebuia rosea",
   "common_name": "Tecoma",
   "size_class": "Large",
   "road_distance_m": "6-10",
   "wood_density_g_cm3": 0.55
  },
  {
   "scientific_name": "Hopea odorata",
   "common_name": "Merawan Siput Jantan",
   "size_class": "Large",
   "road_distance_m": "6-10",
   "wood_density_g_cm3": 0.75
  },
  {
   "scientific_name": "Peltophorum pterocarpum",
   "common_name": "Batai Laut",
   "size_class": "Large",
   "road_distance_m": "6-10",
   "wood_density_g_cm3": 0.6
  },
  {
   "scientific_name": "Andira inermis",
   "common_name": "Kedondong Hutan",
   "size_class": "Medium",
   "road_distance_m": "6-8",
   "wood_density_g_cm3": 0.65
  },
  {
   "scientific_name": "Azadirachta indica",
   "common_name": "Mambu / Neem",
   "size_class": "Medium",
   "road_distance_m": "4-8",
   "wood_density_g_cm3": 0.65
  },
  {
   "scientific_name": "Bucida molineti",
   "common_name": "Spiny Black Olive",
   "size_class": "Medium",
   "road_distance_m": "4-8",
   "wood_density_g_cm3": 0.75
  },
  {
   "scientific_name": "Dalbergia oliveri",
   "common_name": "Tamalan",
   "size_class": "Medium",
   "road_distance_m": "4-8",
   "wood_density_g_cm3": 0.8
  },
  {
   "scientific_name": "Lagerstroemia speciosa",
   "common_name": "Bungor",
   "size_class": "Medium",
   "road_distance_m": "4-8",
   "wood_density_g_cm3": 0.55
  },
  {
   "scientific_name": "Bauhinia x blakeana",
   "common_name": "Tapak Kuda",
   "size_class": "Medium",
   "road_distance_m": "4-8",
   "wood_density_g_cm3": 0.6
  },
  {
   "scientific_name": "Pteleocarpa lamponga",
   "common_name": "Tembusu Tikus",
   "size_class": "Medium",
   "road_distance_m": "4-8",
   "wood_density_g_cm3": 0.6
  },
  {
   "scientific_name": "Dillenia indica",
   "common_name": "Simpoh India",
   "size_class": "Medium",
   "road_distance_m": "4-8",
   "wood_density_g_cm3": 0.65
  }
 ],
 "size_parameters": {
  "Large": {
   "maturity_dbh_cm": 50,
   "maturity_height_m": 18
  },
  "Medium": {
   "maturity_dbh_cm": 30,
   "maturity_height_m": 10
  }
 },
 "calculation_parameters": {
  "chave_coefficient": 0.0673,
  "chave_exponent": 0.976,
  "chave_formula": "AGB = 0.0673 * (rho * D^2 * H)^0.976  |  rho = wood density (g/cm3), D = DBH (cm), H = height (m) -> AGB (kg)",
  "carbon_fraction": 0.47,
  "planting_density_per_ha": 150,
  "reference": {
   "wood_density": "Zanne, A.E., et al. (2015). Towards a worldwide wood economics spectrum. Dryad Digital Repository. (values as listed in wood_density.txt)",
   "biomass_allometry": "Chave, J., et al. (2014). Improved allometric models to estimate aboveground biomass of tropical trees. Global Change Biology 20:3177-3190",
   "carbon_fraction": "IPCC Guidelines (2019 Refinement) — carbon fraction of dry biomass = 0.47"
  }
 }
};
