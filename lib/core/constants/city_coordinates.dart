// City centres used as a starting point before someone places a map pin.

const cityCoordinates = <String, (double, double)>{
  'chennai': (13.0827, 80.2707), 'bengaluru': (12.9716, 77.5946), 'bangalore': (12.9716, 77.5946),
  'mumbai': (19.0760, 72.8777), 'delhi': (28.6139, 77.2090), 'new delhi': (28.6139, 77.2090),
  'hyderabad': (17.3850, 78.4867), 'kochi': (9.9312, 76.2673), 'kolkata': (22.5726, 88.3639),
  'pune': (18.5204, 73.8567), 'ahmedabad': (23.0225, 72.5714), 'coimbatore': (11.0168, 76.9558),
  'madurai': (9.9252, 78.1198), 'jaipur': (26.9124, 75.7873), 'lucknow': (26.8467, 80.9462),
  'trichy': (10.7905, 78.7047), 'tiruchirappalli': (10.7905, 78.7047), 'salem': (11.6643, 78.1460),
  'thiruvananthapuram': (8.5241, 76.9366), 'visakhapatnam': (17.6868, 83.2185), 'mysuru': (12.2958, 76.6394),
  'chandigarh': (30.7333, 76.7794), 'bhopal': (23.2599, 77.4126), 'nagpur': (21.1458, 79.0882),
};

/// Geographic centre of India, used when the city is not in the list.
const indiaCentre = (20.5937, 78.9629);

(double, double) coordinatesOfCity(String city) => cityCoordinates[city.trim().toLowerCase()] ?? indiaCentre;
